/**
 * @fileoverview Tests for the guarded metadata fetch helper (lib/safeFetch).
 */

const dns = require('dns');
const http = require('http');
const net = require('net');

// What the machine's resolver would answer, set per test. Installed before the module under test is loaded.
const realLookup = dns.lookup;
let dnsAnswers = {};
dns.lookup = (hostname, options, callback) => {
    if (typeof options === 'function') {
        callback = options;
        options = {};
    }
    const answer = dnsAnswers[hostname];
    if (!answer)
        return realLookup.call(dns, hostname, options, callback);
    const addresses = answer.map(address => ({ address, family: address.includes(':') ? 6 : 4 }));
    if (options.all)
        return process.nextTick(callback, null, addresses);
    process.nextTick(callback, null, addresses[0].address, addresses[0].family);
};

const { fetchMetadata, createGuardedLookup } = require('../../lib/safeFetch');

const originalEnv = { SELF_HOSTED: process.env.SELF_HOSTED, NODE_ENV: process.env.NODE_ENV };

describe('safeFetch', () => {
    let server, port, hits, handler;

    beforeAll(done => {
        server = http.createServer((req, res) => {
            hits.push(req.url);
            handler(req, res);
        });
        server.listen(0, '127.0.0.1', () => {
            port = server.address().port;
            done();
        });
    });

    afterAll(done => {
        dns.lookup = realLookup;
        if (originalEnv.SELF_HOSTED === undefined) delete process.env.SELF_HOSTED; else process.env.SELF_HOSTED = originalEnv.SELF_HOSTED;
        process.env.NODE_ENV = originalEnv.NODE_ENV;
        server.close(done);
    });

    afterEach(() => { jest.restoreAllMocks(); });

    beforeEach(() => {
        delete process.env.SELF_HOSTED;
        process.env.NODE_ENV = 'test';
        dnsAnswers = {};
        hits = [];
        handler = (req, res) => res.end(JSON.stringify({ name: 'Token' }));
    });

    describe('when the guard is on', () => {
        it.each([
            ['loopback', () => `http://127.0.0.1:${port}/meta`],
            ['loopback IPv6', () => `http://[::1]:${port}/meta`],
            ['cloud metadata', () => 'http://169.254.169.254/latest/meta-data/'],
            ['private IPv4', () => 'http://10.0.0.8/meta'],
            ['Fly private network', () => 'http://[fdaa:0:1234:a7b:1::3]/meta'],
            ['Fly internal name', () => 'http://my-app.internal/meta'],
            ['Fly flycast name', () => 'http://my-app.flycast/meta'],
            ['single label name', () => 'http://redis/meta'],
            ['file protocol', () => 'file:///etc/passwd']
        ])('Should refuse %s without connecting', async (_, getUrl) => {
            expect(await fetchMetadata(getUrl())).toEqual({});
            expect(hits).toEqual([]);
        });

        it('Should refuse a public looking name that resolves to a private address', async () => {
            dnsAnswers['nft.example.com'] = ['10.0.0.8'];

            expect(await fetchMetadata(`http://nft.example.com:${port}/meta`)).toEqual({});
            expect(hits).toEqual([]);
        });

        it('Should refuse a name that resolves to loopback among public addresses', async () => {
            dnsAnswers['nft.example.com'] = ['8.8.8.8', '127.0.0.1'];

            expect(await fetchMetadata(`http://nft.example.com:${port}/meta`)).toEqual({});
            expect(hits).toEqual([]);
        });

        it('Should check every hop of a redirect chain', async () => {
            const calls = [];
            const axios = require('axios');
            const spy = jest.spyOn(axios, 'get').mockImplementation(async (url) => {
                calls.push(url);
                return { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' }, data: '' };
            });

            expect(await fetchMetadata('https://meta.example.com/1.json')).toEqual({});
            expect(calls).toEqual(['https://meta.example.com/1.json']);
            spy.mockRestore();
        });

        it('Should use an agent that checks DNS answers on every hop', async () => {
            const axios = require('axios');
            const spy = jest.spyOn(axios, 'get').mockResolvedValue({ status: 200, headers: {}, data: { name: 'Token' } });

            expect(await fetchMetadata('https://meta.example.com/1.json')).toEqual({ name: 'Token' });

            const config = spy.mock.calls[0][1];
            expect(config.maxRedirects).toEqual(0);
            expect(config.httpsAgent.options.lookup).toEqual(expect.any(Function));
            expect(config.httpAgent.options.lookup).toEqual(expect.any(Function));
            expect(config.maxContentLength).toEqual(1024 * 1024);
            expect(config.timeout).toEqual(15000);
            spy.mockRestore();
        });
    });

    describe('createGuardedLookup', () => {
        const lookup = createGuardedLookup();
        const resolve = (hostname, options = {}) => new Promise((resolveResult, reject) =>
            lookup(hostname, options, (error, ...result) => error ? reject(error) : resolveResult(result)));

        it('Should resolve a name with public answers', async () => {
            dnsAnswers['nft.example.com'] = ['8.8.8.8'];

            expect(await resolve('nft.example.com')).toEqual(['8.8.8.8', 4]);
            expect(await resolve('nft.example.com', { all: true })).toEqual([[{ address: '8.8.8.8', family: 4 }]]);
        });

        it('Should refuse a name with a private answer', async () => {
            dnsAnswers['nft.example.com'] = ['fdaa:0:1234:a7b:1::3'];

            await expect(resolve('nft.example.com')).rejects.toThrow('non-public address');
            await expect(resolve('nft.example.com', { all: true })).rejects.toThrow('non-public address');
        });
    });

    describe('on self-hosted installs', () => {
        beforeEach(() => {
            process.env.SELF_HOSTED = 'true';
            process.env.NODE_ENV = 'production';
        });

        it.each([
            ['loopback', () => `http://127.0.0.1:${port}/meta`],
            ['a private address', () => 'http://192.168.1.10/meta'],
            ['a link-local address', () => 'http://169.254.169.254/meta'],
            ['a container name', () => 'http://redis/meta']
        ])('Should refuse %s without connecting', async (_, getUrl) => {
            const spy = jest.spyOn(require('axios'), 'get');

            expect(await fetchMetadata(getUrl())).toEqual({});
            expect(spy).not.toHaveBeenCalled();
            spy.mockRestore();
        });

        it('Should refuse a name that resolves to a private address', async () => {
            dnsAnswers['nft.example.com'] = ['127.0.0.1'];

            expect(await fetchMetadata(`http://nft.example.com:${port}/meta`)).toEqual({});
            expect(hits).toEqual([]);
        });

        it('Should refuse a redirect to a private address', async () => {
            const spy = jest.spyOn(require('axios'), 'get')
                .mockResolvedValueOnce({ status: 302, headers: { location: `http://127.0.0.1:${port}/meta` }, data: '' });

            expect(await fetchMetadata('https://meta.example.com/1.json')).toEqual({});
            expect(hits).toEqual([]);
            spy.mockRestore();
        });

        it('Should refuse a redirect to a name that resolves to a private address', async () => {
            dnsAnswers['nft.example.com'] = ['127.0.0.1'];
            const spy = jest.spyOn(require('axios'), 'get')
                .mockResolvedValueOnce({ status: 302, headers: { location: `http://nft.example.com:${port}/meta` }, data: '' });

            expect(await fetchMetadata('https://meta.example.com/1.json')).toEqual({});
            expect(hits).toEqual([]);
            spy.mockRestore();
        });

        it.each([
            ['a public URL', 'https://meta.example.com/1.json'],
            ['an IPFS gateway URL', 'https://ipfs.io/ipfs/QmTokenHash/1.json']
        ])('Should fetch %s, checking DNS answers', async (_, url) => {
            const spy = jest.spyOn(require('axios'), 'get').mockResolvedValue({ status: 200, headers: {}, data: { name: 'Token' } });

            expect(await fetchMetadata(url)).toEqual({ name: 'Token' });
            expect(spy.mock.calls[0][1].httpsAgent.options.lookup).toEqual(expect.any(Function));
            spy.mockRestore();
        });
    });

    describe('in development', () => {
        beforeEach(() => { process.env.NODE_ENV = 'development'; });

        it('Should fetch a private address on a self-hosted install too', async () => {
            process.env.SELF_HOSTED = 'true';

            expect(await fetchMetadata(`http://127.0.0.1:${port}/meta`)).toEqual({ name: 'Token' });
        });

        it('Should fetch a private address', async () => {
            expect(await fetchMetadata(`http://127.0.0.1:${port}/meta`)).toEqual({ name: 'Token' });
            expect(hits).toEqual(['/meta']);
        });

        it('Should follow redirects, up to 5', async () => {
            handler = (req, res) => {
                const step = Number(req.url.slice(1)) || 0;
                if (step < 3) {
                    res.statusCode = 302;
                    res.setHeader('Location', `/${step + 1}`);
                    return res.end();
                }
                res.end(JSON.stringify({ step }));
            };

            expect(await fetchMetadata(`http://127.0.0.1:${port}/`)).toEqual({ step: 3 });
        });

        it('Should give up after 5 redirects', async () => {
            handler = (req, res) => { res.statusCode = 302; res.setHeader('Location', '/again'); res.end(); };

            expect(await fetchMetadata(`http://127.0.0.1:${port}/`)).toEqual({});
            expect(hits.length).toEqual(6);
        });

        it('Should return {} for a body over 1 MB', async () => {
            handler = (req, res) => res.end(JSON.stringify({ name: 'x'.repeat(1024 * 1024 + 10) }));

            expect(await fetchMetadata(`http://127.0.0.1:${port}/big`)).toEqual({});
        });

        it('Should return {} when the server does not answer in time', async () => {
            handler = () => {};

            const result = await fetchMetadata(`http://127.0.0.1:${port}/slow`, { timeout: 200 });

            expect(result).toEqual({});
        });

        it('Should return {} on an error status', async () => {
            handler = (req, res) => { res.statusCode = 500; res.end('nope'); };

            expect(await fetchMetadata(`http://127.0.0.1:${port}/meta`)).toEqual({});
        });
    });

    describe.each([['hosted', undefined], ['self-hosted', 'true']])('URLs that URL parsers read differently (%s)', (_, selfHosted) => {
        let connections, connectSpy;
        const countConnection = () => connections++;

        beforeEach(() => {
            if (selfHosted) process.env.SELF_HOSTED = selfHosted;
            process.env.NODE_ENV = 'production';
            dnsAnswers = { localhost: ['127.0.0.1'], redis: ['127.0.0.1'], 'priv.example.test': ['127.0.0.1'] };
            connections = 0;
            server.on('connection', countConnection);
            // These forms dial the default port, where a test cannot listen: send those dials to the local server
            const connect = net.Socket.prototype.connect;
            connectSpy = jest.spyOn(net.Socket.prototype, 'connect').mockImplementation(function(...args) {
                const options = Array.isArray(args[0]) ? args[0][0] : args[0];
                if (Number(options.port) === 80)
                    options.port = port;
                return connect.apply(this, args);
            });
        });

        afterEach(() => {
            connectSpy.mockRestore();
            server.off('connection', countConnection);
        });

        const urls = [
            ...['\'', '"', ';', '`', '{', '}', '%7b'].map(character => `http://127.0.0.1${character}.example.com/a`),
            'http://redis;.example.com/a',
            'http://priv.example.test;.example.com/a',
            'http:///pub.example.com/a',
            'http:///8.8.8.8/a'
        ];

        it.each(urls)('Should not connect for %s', async (url) => {
            expect(await fetchMetadata(url, { timeout: 2000 })).toEqual({});
            expect(connections).toEqual(0);
        });

        it.each(urls.filter(url => !url.startsWith('http:///')))('Should not connect for a redirect to %s', async (location) => {
            const spy = jest.spyOn(require('axios'), 'get')
                .mockResolvedValueOnce({ status: 302, headers: { location }, data: '' });

            expect(await fetchMetadata('https://meta.example.com/1.json', { timeout: 2000 })).toEqual({});
            expect(spy).toHaveBeenCalledTimes(2);
            expect(connections).toEqual(0);
            spy.mockRestore();
        });
    });

    describe.each([['hosted', undefined], ['self-hosted', 'true']])('with a proxy in the environment (%s)', (_, selfHosted) => {
        const proxyVariables = ['http_proxy', 'HTTP_PROXY'];
        let proxy, proxied, saved;

        beforeAll(done => {
            proxy = http.createServer((req, res) => {
                proxied.push(req.url);
                res.end(JSON.stringify({ name: 'From the proxy' }));
            });
            proxy.listen(0, '127.0.0.1', done);
        });
        afterAll(done => { proxy.close(done); });

        beforeEach(() => {
            if (selfHosted) process.env.SELF_HOSTED = selfHosted;
            process.env.NODE_ENV = 'production';
            proxied = [];
            saved = proxyVariables.map(name => process.env[name]);
            proxyVariables.forEach(name => { process.env[name] = `http://127.0.0.1:${proxy.address().port}`; });
        });
        afterEach(() => {
            proxyVariables.forEach((name, i) => {
                if (saved[i] === undefined) delete process.env[name]; else process.env[name] = saved[i];
            });
        });

        it('Should fetch a public URL directly', async () => {
            // A public name, checked as such, then served by the local server
            dnsAnswers['nft.example.com'] = ['8.8.8.8'];
            const connect = net.Socket.prototype.connect;
            jest.spyOn(net.Socket.prototype, 'connect').mockImplementation(function(...args) {
                const options = Array.isArray(args[0]) ? args[0][0] : args[0];
                const { lookup } = options;
                if (options.host === 'nft.example.com')
                    options.lookup = (host, lookupOptions, callback) => lookup(host, lookupOptions, error => {
                        if (error) return callback(error);
                        if (lookupOptions.all) return callback(null, [{ address: '127.0.0.1', family: 4 }]);
                        callback(null, '127.0.0.1', 4);
                    });
                return connect.apply(this, args);
            });

            expect(await fetchMetadata(`http://nft.example.com:${port}/meta`)).toEqual({ name: 'Token' });
            expect(hits).toEqual(['/meta']);
            expect(proxied).toEqual([]);
        });
    });
});

