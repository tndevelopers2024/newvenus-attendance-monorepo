import { io } from 'socket.io-client';

// VITE_SOCKET_URL sets the Socket.IO server. Set it to "off" where there is no Socket.IO
// server (e.g. Vercel serverless): live notifications are then skipped instead of retrying.
const URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000'; // Backend URL

const offSocket = {
    connected: false,
    id: null,
    on: () => offSocket,
    off: () => offSocket,
    emit: () => offSocket,
    connect: () => offSocket,
    disconnect: () => offSocket,
};

export const socket = URL === 'off' ? offSocket : io(URL, {
    autoConnect: false
});
