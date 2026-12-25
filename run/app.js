const { getSentryDsn } = require('./lib/env');
require('./instrument');
const express = require('express');
const app = express();

const { initializeApp } = require('firebase-admin/app');

const cors = require('cors');

const { ExpressAdapter } = require('@bull-board/express');
const { createBullBoard } = require('@bull-board/api');
const { BullMQAdapter } = require('@bull-board/api/bullMQAdapter');

const bullboardMiddleware = require('./middlewares/bullboard');
const queues = require('./queues');

const api = require('./api');
const { etherscanDispatcher } = require('./lib/etherscanDispatch');
const webhooks = require('./webhooks');
const { clientIpMiddleware, isTrustedProxyAddress } = require('./lib/clientIp');
const logger = require('./lib/logger');

require('./scheduler');

initializeApp();

// Never `true`: that believes X-Forwarded-For from anyone, so a client could pick its own rate-limit key.
// req.ip comes from clientIpMiddleware, which only believes the proxies actually in front of the app.
app.set('trust proxy', isTrustedProxyAddress);
app.use(clientIpMiddleware);

const BODY_PARSER_OPTIONS = { limit: '5mb', inflate: false };

/** Body parser errors (by `type`) answered with a plain text message. */
const BODY_REFUSALS = {
    'entity.too.large': { status: 413, message: 'Request too large (5 MB maximum).' },
    'encoding.unsupported': { status: 415, message: 'Compressed requests are not supported.' }
};

app.use(express.json({
    ...BODY_PARSER_OPTIONS,
    verify: function(req, res, buf) {
        var url = req.originalUrl;
        if (url.startsWith('/webhooks/stripe')) {
            req.rawBody = buf.toString()
        }
    }
}));
app.use(express.urlencoded({ ...BODY_PARSER_OPTIONS, extended: true }));
app.use(cors({ origin: '*', methods: ['GET', 'POST', 'OPTIONS', 'DELETE', 'PUT'] }));

app.use(etherscanDispatcher);

const serverAdapter = new ExpressAdapter();
serverAdapter.setBasePath('/bull');
createBullBoard({
    queues: Object.values(queues).map(queue => new BullMQAdapter(queue)),
    serverAdapter: serverAdapter,
});

app.use('/api', api);
app.use('/webhooks', webhooks);

app.use('/bull', bullboardMiddleware, serverAdapter.getRouter());

app.use((error, req, res, next) => {
    const refusal = BODY_REFUSALS[error.type];
    if (!refusal)
        return next(error);

    logger.warn(refusal.message, {
        method: req.method,
        path: req.path,
        contentLength: req.headers['content-length'],
        contentEncoding: req.headers['content-encoding']
    });
    res.status(refusal.status).type('text').send(refusal.message);
});

if (getSentryDsn()) {
    const Sentry = require('@sentry/node');
    Sentry.setupExpressErrorHandler(app);
}

module.exports = app;
