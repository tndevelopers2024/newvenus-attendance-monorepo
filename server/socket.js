let io;

module.exports = {
    init: (httpServer) => {
        io = require('socket.io')(httpServer, {
            cors: {
                origin: '*', // Allow all origins for dev/testing
                methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH']
            }
        });
        return io;
    },
    getIO: () => {
        if (!io) {
            // No Socket.IO server (e.g. Vercel serverless): emits become no-ops instead of errors.
            const noop = { emit: () => false, to: () => noop, in: () => noop, except: () => noop };
            return noop;
        }
        return io;
    }
};
