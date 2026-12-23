'use client';

import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';

export interface RealtimeEventPayload {
  eventId?: string;
  orderId?: string;
  requestId?: string;
  tableCode?: string;
  tableLabel?: string;
  sessionCode?: string;
  roundNumber?: number;
  type?: string;
  allReady?: boolean;
  partiallyReady?: boolean;
  items?: Array<{ stationCode: string; name: string; qty: number }>;
  speakText?: string | null;
  invoiceId?: string;
  status?: string;
  ts?: number;
  [key: string]: unknown;
}

export function useRealtime(
  mode: 'guest' | 'waiter' | 'kitchen' | 'cashier' | 'admin',
  onUpdate: (eventName?: string, payload?: RealtimeEventPayload) => void,
  onReconnect?: () => void,
) {
  const [connected, setConnected] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<number>(Date.now());
  const callbackRef = useRef(onUpdate);
  const reconnectRef = useRef(onReconnect);
  const hadDisconnectRef = useRef(false);
  callbackRef.current = onUpdate;
  reconnectRef.current = onReconnect;

  useEffect(() => {
    const socket: Socket = io({
      path: '/socket.io',
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
    });

    const join = () => {
      if (mode === 'guest') {
        socket.emit('join_guest');
      } else {
        socket.emit('join_staff', mode);
      }
    };

    socket.on('connect', () => {
      setConnected(true);
      setLastSyncedAt(Date.now());
      join();
      if (hadDisconnectRef.current) {
        hadDisconnectRef.current = false;
        reconnectRef.current?.();
      }
      callbackRef.current('connect', { ts: Date.now() });
    });

    socket.on('disconnect', () => {
      hadDisconnectRef.current = true;
      setConnected(false);
    });

    const events = [
      'order_placed',
      'order_approved',
      'order_rejected',
      'order_preparing',
      'order_ready',
      'order_served',
      'order_updated',
      'order_cancelled',
      'service_request',
      'request_acknowledged',
      'request_done',
      'bill_paid',
      'bill_reopened',
      'bill_updated',
      'session_closed',
      'tables_changed',
      'menu_changed',
      'guest_joined',
      'pin_rotated',
      'whatsapp_status',
    ];

    for (const ev of events) {
      socket.on(ev, (payload?: RealtimeEventPayload) => {
        setLastSyncedAt(Date.now());
        callbackRef.current(ev, payload);
      });
    }

    // 10s polling fallback while disconnected
    const pollId = window.setInterval(() => {
      if (!socket.connected) {
        callbackRef.current('poll_fallback', { ts: Date.now() });
      }
    }, 10_000);

    return () => {
      window.clearInterval(pollId);
      socket.disconnect();
    };
  }, [mode]);

  return { connected, lastSyncedAt };
}
