import { EventEmitter } from 'node:events';
import tls from 'node:tls';
import type { Logging } from 'homebridge';
import { discoverPlayers } from '../../discovery/playerDiscovery.ts';
import type { PairedPlayer, PlayerCredentials } from '../../pairedPlayerFile.ts';
import { PlayerAddress } from '../domain/playerAddress.ts';
import { PlayerTimeout, PlayerUnreachable } from '../domain/player.ts';
import type { Player, PlayerKey, PlayerState, Wait } from '../domain/player.ts';
import { splitFrames } from './remoteMessageFrames.ts';
import { configureMessage, keyPress, linkLaunch, pingResponse, readRemoteMessage, setActiveMessage } from './remoteMessages.ts';
import type { ReceivedRemoteMessage } from './remoteMessages.ts';

const REMOTE_PORT = 6466;
const SILENCE_LIMIT_MS = 15_000;
const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 10_000;
const SEARCH_MS = 3_000;
const UNREACHABLE: PlayerState = { isReady: false, isPowered: false, foregroundApp: undefined, awakeSince: undefined };

export class AndroidTvPlayer implements Player {
  private readonly address: PlayerAddress;
  private answeredHost: string;
  private credentials: PlayerCredentials;
  private readonly readCredentials: () => Promise<PlayerCredentials | undefined>;
  private readonly log: Logging;
  private readonly changes = new EventEmitter();
  private socket: tls.TLSSocket | undefined;
  private current = UNREACHABLE;
  private reconnectDelayMs = RECONNECT_MIN_MS;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private isClosed = false;
  private reportedFailure: string | undefined;

  constructor(pairedPlayer: PairedPlayer, readCredentials: () => Promise<PlayerCredentials | undefined>, log: Logging) {
    this.address = new PlayerAddress(pairedPlayer.host);
    this.answeredHost = pairedPlayer.host;
    this.credentials = pairedPlayer.credentials;
    this.readCredentials = readCredentials;
    this.log = log;
  }

  connect(): void {
    // the player presents a self-signed certificate
    const socket = tls.connect({ host: this.address.host(), port: REMOTE_PORT, ...this.credentials, rejectUnauthorized: false });
    this.socket = socket;
    let pending: Buffer = Buffer.alloc(0);

    // the player pings every 5 s, silence means a dead link
    socket.setTimeout(SILENCE_LIMIT_MS, () => socket.destroy(new Error('player went silent')));
    socket.on('data', (chunk) => {
      const { frames, rest } = splitFrames(Buffer.concat([pending, chunk]));
      pending = rest;
      this.receiveFrames(socket, frames);
    });
    socket.on('error', (error) => this.reportFailure(error.message));
    socket.on('close', () => this.reconnectLater());
  }

  close(): void {
    this.isClosed = true;
    clearTimeout(this.reconnectTimer);
    this.socket?.destroy();
  }

  state(): PlayerState {
    return this.current;
  }

  onStateChange(listener: (state: PlayerState) => void): void {
    this.changes.on('change', () => listener(this.current));
  }

  onMove(listener: (host: string) => void): void {
    this.changes.on('move', listener);
  }

  waitUntil(isReached: (state: PlayerState) => boolean, { timeoutMs, signal, failure }: Wait): Promise<void> {
    if (isReached(this.current)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const stopWaiting = () => {
        clearTimeout(timer);
        this.changes.off('change', onChange);
        signal.removeEventListener('abort', onAbort);
      };
      const onChange = () => {
        if (!isReached(this.current)) return;
        stopWaiting();
        resolve();
      };
      const onAbort = () => {
        stopWaiting();
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        stopWaiting();
        reject(new PlayerTimeout(failure));
      }, timeoutMs);
      this.changes.on('change', onChange);
      signal.addEventListener('abort', onAbort);
    });
  }

  pressKey(key: PlayerKey): Promise<void> {
    return this.send(keyPress(key));
  }

  openLink(link: string): Promise<void> {
    return this.send(linkLaunch(link));
  }

  private send(message: Uint8Array): Promise<void> {
    const socket = this.socket;
    if (!socket || !this.current.isReady) return Promise.reject(new PlayerUnreachable());
    return new Promise((resolve, reject) => {
      socket.write(message, (error) => (error ? reject(error) : resolve()));
    });
  }

  private receiveFrames(socket: tls.TLSSocket, frames: Buffer[]): void {
    try {
      for (const frame of frames) this.receive(socket, readRemoteMessage(frame));
    } catch (error) {
      socket.destroy(new Error('unreadable message from player', { cause: error }));
    }
  }

  private receive(socket: tls.TLSSocket, message: ReceivedRemoteMessage): void {
    if (message.remoteConfigure) {
      socket.write(configureMessage());
    } else if (message.remoteSetActive) {
      socket.write(setActiveMessage());
    } else if (message.remotePingRequest) {
      socket.write(pingResponse(message.remotePingRequest.val1 ?? 0));
    } else if (message.remoteStart) {
      this.markReady(message.remoteStart.started ?? false);
    } else if (message.remoteImeKeyInject) {
      const foregroundApp = message.remoteImeKeyInject.appInfo?.appPackage;
      this.update({ ...this.current, foregroundApp });
    }
  }

  // ready only once the power state is known: POWER is a toggle, sent blind it would switch a running player off
  private markReady(isPowered: boolean): void {
    this.reportPower(isPowered);
    this.reportedFailure = undefined;
    this.address.markAnswered();
    this.noticeMove();
    this.reconnectDelayMs = RECONNECT_MIN_MS;
    // a session cannot tell how long the player was awake before it: first seen awake counts as waking
    const awakeSince = isPowered ? (this.current.awakeSince ?? Date.now()) : undefined;
    this.update({ ...this.current, isReady: true, isPowered, awakeSince });
  }

  private reportPower(isPowered: boolean): void {
    const { isReady, isPowered: wasPowered } = this.current;
    const host = this.address.host();
    if (!isReady) this.log.info(`Player ${host} connected, ${isPowered ? 'awake' : 'asleep'}`);
    else if (isPowered !== wasPowered) this.log.info(`Player ${host} ${isPowered ? 'woke up' : 'went to sleep'}`);
  }

  private noticeMove(): void {
    const host = this.address.host();
    if (host === this.answeredHost) return;
    this.log.info(`Player moved from ${this.answeredHost} to ${host}`);
    this.answeredHost = host;
    this.changes.emit('move', host);
  }

  private reconnectLater(): void {
    const wasReady = this.current.isReady;
    if (wasReady) this.log.warn(`Player ${this.address.host()} connection lost, reconnecting`);
    this.update(UNREACHABLE);
    if (this.isClosed) return;
    if (wasReady) return this.connectLater();
    this.address.markUnanswered();
    void this.searchThenConnect();
  }

  // the box can hand the player a new address: follow it through its network announcement
  private async searchThenConnect(): Promise<void> {
    const announced = await discoverPlayers(SEARCH_MS);
    this.address.moveAmong(announced.map((player) => player.host));
    this.connectLater();
  }

  private connectLater(): void {
    if (this.isClosed) return;
    this.reconnectTimer = setTimeout(() => void this.renewCredentialsThenConnect(), this.reconnectDelayMs);
    this.reconnectDelayMs = Math.min(this.reconnectDelayMs * 2, RECONNECT_MAX_MS);
  }

  // pairing again from the settings page replaces the keys the player accepts
  private async renewCredentialsThenConnect(): Promise<void> {
    const onFile = await this.readCredentials().catch((error: unknown) => {
      this.log.warn('Could not read the player pairing, keeping the current one', error);
      return undefined;
    });
    if (onFile && onFile.cert !== this.credentials.cert) {
      this.log.info('Player pairing renewed, connecting with it');
      this.credentials = onFile;
    }
    if (!this.isClosed) this.connect();
  }

  // a dead link retries every few seconds: each failure is told once per outage
  private reportFailure(message: string): void {
    if (message === this.reportedFailure) return;
    this.reportedFailure = message;
    this.log.warn(`Player ${this.address.host()}: ${message}`);
  }

  private update(state: PlayerState): void {
    this.current = state;
    this.changes.emit('change');
  }
}
