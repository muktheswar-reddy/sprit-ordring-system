'use client';

import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';

export function useRealtime(
  mode: 'guest' | 'waiter' | 'kitchen' | 'cashier' | 'admin',
  onUpdate: () => void,
) {
  const [connected, setConnected] = useState(true);
  const callbackRef = useRef(onUpdate);
  callbackRef.current = onUpdate;

  useEffect(() => {
    const socket: Socket = io({
      path: '/socket.io',
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });

    const join = () => {
      if (mode === 'guest') {
        socket.emit('join_guest');
      } else {
        socket.emit('join_staff', mode);
      }
    };

    const handleEvent = () => callbackRef.current();

    socket.on('connect', () => {
      setConnected(true);
      join();
      callbackRef.current();
    });
    socket.on('disconnect', () => setConnected(false));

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
      'request_done',
      'bill_paid',
      'bill_reopened',
      'bill_updated',
      'session_closed',
      'tables_changed',
      'menu_changed',
      'guest_joined',
    ];
    for (const ev of events) socket.on(ev, handleEvent);

    // 10s polling fallback while disconnected
    const pollId = window.setInterval(() => {
      if (!socket.connected) {
        callbackRef.current();
      }
    }, 10_000);

    return () => {
      window.clearInterval(pollId);
      socket.disconnect();
    };
  }, [mode]);

  return { connected };
}
