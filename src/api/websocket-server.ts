import { WebSocketServer, WebSocket } from 'ws';
import type { IncomingMessage, Server } from 'http';
import type { BotEvent } from '../db/types';

let wss: WebSocketServer | null = null;
const clients = new Set<WebSocket>();

export function initWebSocketServer(server: Server): WebSocketServer {
    wss = new WebSocketServer({ server, path: '/ws' });

    wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
        clients.add(ws);
        console.log(`[WS] Client connected (${clients.size} total)`);

        ws.send(JSON.stringify({ type: 'CONNECTED', timestamp: new Date().toISOString(), data: {} }));

        ws.on('close', () => {
            clients.delete(ws);
            console.log(`[WS] Client disconnected (${clients.size} remaining)`);
        });

        ws.on('error', (err) => {
            console.error('[WS] Client error:', err.message);
            clients.delete(ws);
        });
    });

    return wss;
}

export function emitEvent(event: BotEvent): void {
    if (clients.size === 0) return;
    const payload = JSON.stringify(event);
    for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
            try {
                client.send(payload);
            } catch (_) {}
        }
    }
}

export function broadcastLog(message: string): void {
    emitEvent({
        type: 'LOG',
        timestamp: new Date().toISOString(),
        data: { message },
    });
}

export function getConnectedClients(): number {
    return clients.size;
}
