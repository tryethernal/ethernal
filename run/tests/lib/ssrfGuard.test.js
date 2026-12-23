const dns = require('dns');
const http = require('http');
const net = require('net');
const ethers = require('ethers');

// What the machine's resolver would answer, set per test. Installed BEFORE the guard so the guard wraps it.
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
afterAll(() => { dns.lookup = realLookup; });

const { guardRpcUrl, guardRpcUrlResolved, isPublicIp, BlockedRpcUrlError } = require('../../lib/ssrfGuard');

const originalEnv = { SELF_HOSTED: process.env.SELF_HOSTED, NODE_ENV: process.env.NODE_ENV };
beforeEach(() => {
    delete process.env.SELF_HOSTED;
    process.env.NODE_ENV = 'test';
    dnsAnswers = {};
});
afterAll(() => {
    if (originalEnv.SELF_HOSTED === undefined) delete process.env.SELF_HOSTED; else process.env.SELF_HOSTED = originalEnv.SELF_HOSTED;
    process.env.NODE_ENV = originalEnv.NODE_ENV;
});

describe('isPublicIp', () => {
    it.each([
        '127.0.0.1', '127.255.255.254', '10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255', '192.168.0.1',
        '169.254.169.254', '0.0.0.0', '100.64.0.1', '224.0.0.1', '255.255.255.255',
        '::1', '::', 'fdaa:0:1234:a7b:1::3', 'fc00::1', 'fe80::1', 'ff02::1',
        '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:a9fe:a9fe', '64:ff9b::7f00:1', '2002:7f00:1::', 'not an ip'
    ])('refuses %s', (ip) => {
        expect(isPublicIp(ip)).toBe(false);
    });

    it.each([
        '8.8.8.8', '1.1.1.1', '172.15.255.255', '172.32.0.1', '100.63.255.255', '2606:4700:4700::1111', '::ffff:8.8.8.8'
    ])('accepts %s', (ip) => {
        expect(isPublicIp(ip)).toBe(true);
    });
});

describe('guardRpcUrl', () => {
    it.each([
        'http://localhost:8545',
        'http://LOCALHOST.:8545',
        'http://anvil.localhost:8545',
        'ws://localhost:8546',
        'http://127.0.0.1:8545',
        'http://127.1/',
        'http://2130706433/',
        'http://0x7f.0.0.1/',
        'http://[::1]:8545',
        'http://[::ffff:127.0.0.1]:8545',
        'http://10.0.0.5:8545',
        'http://172.16.4.4',
        'http://192.168.1.10:8545',
        'http://169.254.169.254/latest/meta-data/',
        'http://[fdaa:0:1234:a7b:1::3]:8080',
        'http://ethernal.internal:8080',
        'http://ethernal-db.flycast:5432',
        'http://printer.local',
        'http://redis:6379',
        'http://user:pass@127.0.0.1:8545',
        'ftp://rpc.example.com',
        'file:///etc/passwd',
        'not a url'
    ])('refuses %s', (url) => {
        expect(() => guardRpcUrl(url)).toThrow(BlockedRpcUrlError);
    });

    it.each([
        'https://eth.llamarpc.com',
        'https://user:pass@rpc.example.com/path?key=1',
        'wss://rpc.example.com/ws',
        'http://8.8.8.8:8545',
        'http://[2606:4700:4700::1111]:8545'
    ])('accepts %s', (url) => {
        expect(() => guardRpcUrl(url)).not.toThrow();
    });

    it('Should tell the user why in a message that is safe to display', () => {
        expect(() => guardRpcUrl('http://10.0.0.5')).toThrow(/publicly reachable address/);
    });

    it('Should not apply on self-hosted installs, where the RPC often lives on a private address', () => {
        process.env.SELF_HOSTED = 'true';
        expect(() => guardRpcUrl('http://localhost:8545')).not.toThrow();
        expect(() => guardRpcUrl('http://hardhat:8545')).not.toThrow();
    });

    it('Should not apply in development', () => {
        process.env.NODE_ENV = 'development';
        expect(() => guardRpcUrl('http://localhost:8545')).not.toThrow();
    });
});

describe('connection-time DNS check', () => {
    let server, port, hits;

    beforeAll((done) => {
        hits = 0;
        server = http.createServer((req, res) => {
            hits++;
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ jsonrpc: '2.0', id: 42, result: '0x1' }));
        });
        server.listen(0, '127.0.0.1', () => {
            port = server.address().port;
            done();
        });
    });
    afterAll((done) => { server.close(done); });
    beforeEach(() => { hits = 0; });

    const lookup = (hostname, options = {}) => new Promise((resolve, reject) =>
        dns.lookup(hostname, options, (error, address, family) => error ? reject(error) : resolve({ address, family }))
    );

    it('Should refuse a public-looking hostname that resolves to a private address', async () => {
        dnsAnswers['private.example.test'] = ['10.0.0.8'];
        guardRpcUrl('https://private.example.test');

        await expect(lookup('private.example.test')).rejects.toThrow(BlockedRpcUrlError);
        await expect(lookup('private.example.test', { all: true })).rejects.toThrow(BlockedRpcUrlError);
    });

    it('Should refuse a host as soon as any of its addresses is private', async () => {
        dnsAnswers['mixed.example.test'] = ['93.184.216.34', '127.0.0.1'];
        guardRpcUrl('https://mixed.example.test');

        await expect(lookup('mixed.example.test', { all: true })).rejects.toThrow(BlockedRpcUrlError);
    });

    it('Should check every lookup, so a host that rebinds after validation is caught', async () => {
        dnsAnswers['rebind.example.test'] = ['93.184.216.34'];
        guardRpcUrl('https://rebind.example.test');
        await expect(lookup('rebind.example.test')).resolves.toEqual({ address: '93.184.216.34', family: 4 });

        dnsAnswers['rebind.example.test'] = ['127.0.0.1'];

        await expect(lookup('rebind.example.test')).rejects.toThrow(BlockedRpcUrlError);
    });

    it('Should hand back the same shape dns.lookup does for a public host', async () => {
        dnsAnswers['public.example.test'] = ['93.184.216.34', '2606:2800:220:1::1'];
        guardRpcUrl('https://public.example.test');

        await expect(lookup('public.example.test')).resolves.toEqual({ address: '93.184.216.34', family: 4 });
        const all = await new Promise((resolve, reject) =>
            dns.lookup('public.example.test', { all: true }, (e, a) => e ? reject(e) : resolve(a)));
        expect(all.map(a => a.address)).toEqual(['93.184.216.34', '2606:2800:220:1::1']);
    });

    it('Should never open the connection when an http client targets a rebinding host', async () => {
        dnsAnswers['evil.example.test'] = ['127.0.0.1'];
        guardRpcUrl(`http://evil.example.test:${port}`);

        const error = await new Promise(resolve => http.get(`http://evil.example.test:${port}/`).on('error', resolve));

        expect(error).toBeInstanceOf(BlockedRpcUrlError);
        expect(hits).toBe(0);
    });

    it('Should stop ethers from calling a rebinding host', async () => {
        dnsAnswers['ethers.example.test'] = ['127.0.0.1'];
        const url = `http://ethers.example.test:${port}`;
        guardRpcUrl(url);
        const provider = new ethers.providers.JsonRpcProvider({ url, timeout: 3000, throttleLimit: 1 }, 1);

        await expect(provider.send('eth_chainId', [])).rejects.toThrow();
        expect(hits).toBe(0);
    });

    it('Should leave hostnames it was not asked about alone (Redis, Soketi, Stripe...)', async () => {
        dnsAnswers['soketi.example.test'] = ['127.0.0.1'];

        await expect(lookup('soketi.example.test')).resolves.toEqual({ address: '127.0.0.1', family: 4 });
    });

    it('Should let a public RPC through to the connection (control for the refusals above)', async () => {
        const url = `http://control.example.test:${port}`;
        dnsAnswers['control.example.test'] = ['127.0.0.1'];
        // Same host and same answer, but self-hosted installs accept private addresses
        process.env.SELF_HOSTED = 'true';
        guardRpcUrl(url);
        const provider = new ethers.providers.JsonRpcProvider({ url, timeout: 3000 }, 1);

        await expect(provider.send('eth_chainId', [])).resolves.toBe('0x1');
        expect(hits).toBe(1);
    });
});

describe('self-hosted installs', () => {
    beforeEach(() => {
        process.env.SELF_HOSTED = 'true';
        process.env.NODE_ENV = 'production';
    });

    const lookup = (hostname, options = {}) => new Promise((resolve, reject) =>
        dns.lookup(hostname, options, (error, address, family) => error ? reject(error) : resolve({ address, family }))
    );

    it.each([
        'http://169.254.169.254/latest/meta-data/',
        'http://169.254.0.1:8545',
        'http://169.254.255.254:8545',
        'http://2852039166/',
        'ws://[fe80::1]:8546',
        'http://[febf::1]:8545',
        'http://[::ffff:169.254.169.254]:8545',
        'http://[64:ff9b::a9fe:a9fe]:8545'
    ])('refuses the link-local URL %s', (url) => {
        expect(() => guardRpcUrl(url)).toThrow(BlockedRpcUrlError);
    });

    it.each([
        'http://192.168.1.10:8545',
        'http://10.0.0.5:8545',
        'http://172.20.0.2:8545',
        'http://127.0.0.1:8545',
        'http://[::1]:8545',
        'http://[fd00::5]:8545',
        'http://169.253.0.1:8545',
        'http://169.255.0.1:8545',
        'http://[fec0::1]:8545',
        'http://localhost:8545',
        'http://hardhat:8545',
        'https://rpc.example.com',
        'ftp://rpc.example.com',
        'not a url'
    ])('accepts %s', (url) => {
        expect(() => guardRpcUrl(url)).not.toThrow();
    });

    it('Should say that only link-local addresses are blocked', () => {
        expect(() => guardRpcUrl('http://169.254.169.254')).toThrow('link-local addresses');
        expect(() => guardRpcUrl('http://169.254.169.254')).not.toThrow(/publicly reachable/);
    });

    it.each([
        ['metadata.example.test', ['169.254.169.254']],
        ['v6.example.test', ['fe80::1']],
        ['both-local.example.test', ['169.254.0.7', 'fe80::1']],
        ['linklocal-container', ['169.254.0.7']]
    ])('Should refuse %s, which resolves to a link-local address', async (hostname, answers) => {
        dnsAnswers[hostname] = answers;
        guardRpcUrl(`http://${hostname}:8545`);

        await expect(lookup(hostname)).rejects.toThrow(BlockedRpcUrlError);
        await expect(lookup(hostname, { all: true })).rejects.toThrow(BlockedRpcUrlError);
        await expect(guardRpcUrlResolved(`http://${hostname}:8545`)).rejects.toThrow(BlockedRpcUrlError);
    });

    it.each([
        ['anvil-node', '172.18.0.4'],
        ['rpc.lan.example.test', '192.168.1.10']
    ])('Should keep resolving %s to its private address', async (hostname, address) => {
        dnsAnswers[hostname] = [address];

        await expect(guardRpcUrlResolved(`http://${hostname}:8545`)).resolves.toBeUndefined();
        await expect(lookup(hostname)).resolves.toEqual({ address, family: 4 });
    });

    it('Should resolve a name with private and link-local answers to the private one only', async () => {
        dnsAnswers['mixed-local.example.test'] = ['169.254.0.7', '192.168.1.10', 'fe80::1'];

        await expect(guardRpcUrlResolved('http://mixed-local.example.test:8545')).resolves.toBeUndefined();
        await expect(lookup('mixed-local.example.test')).resolves.toEqual({ address: '192.168.1.10', family: 4 });
        await expect(lookup('mixed-local.example.test', { all: true }))
            .resolves.toEqual({ address: [{ address: '192.168.1.10', family: 4 }], family: undefined });
    });

    it('Should leave development unchanged', () => {
        process.env.NODE_ENV = 'development';

        expect(() => guardRpcUrl('http://169.254.169.254')).not.toThrow();
    });
});

describe('both readings of a URL', () => {
    beforeEach(() => { process.env.NODE_ENV = 'production'; });

    it.each([['hosted', undefined], ['self-hosted', 'true']])('Should refuse a URL without a legacy host (%s)', (_, selfHosted) => {
        if (selfHosted) process.env.SELF_HOSTED = selfHosted;

        expect(() => guardRpcUrl('http:///pub.example.com/')).toThrow('no host');
    });

    it('Should apply the internal name rule to the legacy host on hosted installs', () => {
        expect(() => guardRpcUrl('http://redis;.example.com/')).toThrow('internal hostname');
    });
});

describe('requests made with ethers', () => {
    let server, port, connections, connectSpy;

    beforeAll((done) => {
        server = http.createServer((req, res) => {
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ jsonrpc: '2.0', id: 42, result: '0x1' }));
        });
        server.on('connection', () => connections++);
        server.listen(0, '127.0.0.1', () => {
            port = server.address().port;
            done();
        });
    });
    afterAll((done) => { server.close(done); });

    beforeEach(() => {
        connections = 0;
        dnsAnswers = { localhost: ['127.0.0.1'], redis: ['127.0.0.1'] };
        // Some forms dial the default port, where a test cannot listen: send those dials to the local server
        const connect = net.Socket.prototype.connect;
        connectSpy = jest.spyOn(net.Socket.prototype, 'connect').mockImplementation(function(...args) {
            const options = Array.isArray(args[0]) ? args[0][0] : args[0];
            if (Number(options.port) === 80)
                options.port = port;
            return connect.apply(this, args);
        });
    });
    afterEach(() => { connectSpy.mockRestore(); });

    const request = async (url) => {
        guardRpcUrl(url);
        return new ethers.providers.JsonRpcProvider({ url, timeout: 2000, throttleLimit: 1 }, 1).send('eth_chainId', []);
    };

    describe.each([
        ['hosted', undefined, [
            'http://127.0.0.1;.example.com/',
            'http://169.254.77.1;.example.com/',
            'http://redis;.example.com/',
            'http://wrapped-private.example.test;.example.com/',
            'http:///pub.example.com/'
        ]],
        ['self-hosted', 'true', [
            'http://169.254.77.1;.example.com/',
            'http://wrapped-linklocal.example.test;.example.com/',
            'http:///pub.example.com/'
        ]]
    ])('on %s installs', (_, selfHosted, urls) => {
        beforeEach(() => {
            if (selfHosted) process.env.SELF_HOSTED = selfHosted;
            process.env.NODE_ENV = 'production';
            dnsAnswers['wrapped-private.example.test'] = ['127.0.0.1'];
            dnsAnswers['wrapped-linklocal.example.test'] = ['169.254.0.7'];
        });

        it.each(urls)('Should not connect for %s', async (url) => {
            const error = await request(url).then(() => null, e => e);
            // Refused by the guard, either at once or by ethers reporting what the DNS check answered
            expect(error && (error.serverError || error)).toBeInstanceOf(BlockedRpcUrlError);
            const dialled = connectSpy.mock.calls.map(([first]) => (Array.isArray(first) ? first[0] : first).host);
            expect(dialled.filter(host => net.isIP(host))).toEqual([]);
            expect(connections).toEqual(0);
        });

        it('Should refuse the handoff of a URL whose other reading resolves to a refused address', async () => {
            const name = selfHosted ? 'wrapped-linklocal' : 'wrapped-private';

            await expect(guardRpcUrlResolved(`http://${name}.example.test;.example.com/`)).rejects.toThrow(BlockedRpcUrlError);
        });
    });

    it.each([
        ['127.1', []],
        ['anvil-node', ['127.0.0.1']],
        ['my_node', ['127.0.0.1']],
        ['both.example.test', ['169.254.0.7', '127.0.0.1']]
    ])('Should still reach %s on self-hosted installs', async (host, answers) => {
        process.env.SELF_HOSTED = 'true';
        process.env.NODE_ENV = 'production';
        if (answers.length)
            dnsAnswers[host] = answers;

        await expect(request(`http://${host}:${port}`)).resolves.toBe('0x1');
        expect(connections).toBe(1);
    });
});
