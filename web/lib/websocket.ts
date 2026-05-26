'use client';
import { useEffect, useRef, useState, useCallback } from 'react';
import type { WsEvent } from './types';

const WS_URL = process.env.NEXT_PUBLIC_WS_URL || 'ws://localhost:3001/ws';
const RECONNECT_DELAY = 3000;

export function useWebSocket(onEvent?: (event: WsEvent) => void) {
    const ws = useRef<WebSocket | null>(null);
    const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [connected, setConnected] = useState(false);
    const [events, setEvents] = useState<WsEvent[]>([]);

    const connect = useCallback(() => {
        try {
            const socket = new WebSocket(WS_URL);
            ws.current = socket;

            socket.onopen = () => {
                setConnected(true);
                if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
            };

            socket.onmessage = (msg) => {
                try {
                    const event = JSON.parse(msg.data as string) as WsEvent;
                    setEvents(prev => [event, ...prev].slice(0, 100));
                    onEvent?.(event);
                } catch (_) {}
            };

            socket.onclose = () => {
                setConnected(false);
                reconnectTimer.current = setTimeout(connect, RECONNECT_DELAY);
            };

            socket.onerror = () => {
                socket.close();
            };
        } catch (_) {
            reconnectTimer.current = setTimeout(connect, RECONNECT_DELAY);
        }
    }, [onEvent]);

    useEffect(() => {
        connect();
        return () => {
            if (ws.current) ws.current.close();
            if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
        };
    }, [connect]);

    return { connected, events };
}
