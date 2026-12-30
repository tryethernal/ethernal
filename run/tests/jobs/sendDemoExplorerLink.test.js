require('../mocks/lib/env');
require('../mocks/lib/flags');
require('../mocks/lib/mailjet');

const flags = require('../../lib/flags');

const sendDemoExplorerLink = require('../../jobs/sendDemoExplorerLink');

beforeEach(() => jest.clearAllMocks());

describe('sendDemoExplorerLink', () => {
    it('sends the explorer and claim links to the demo creator', async () => {
        await sendDemoExplorerLink({ data: { email: 'dev@example.com', explorerSlug: 'slug', explorerId: 10 }});
        const message = require('node-mailjet').apiConnect().post.mock.results[0].value.request.mock.calls[0][0].Messages[0];
        expect(message.To[0].Email).toBe('dev@example.com');
        expect(message.TextPart).toContain('https://slug.ethernal.com');
        const token = message.TextPart.match(/explorerToken=([^&\s]+)/)[1];
        expect(require('../../lib/crypto').decode(token)).toMatchObject({ explorerId: 10, purpose: 'demo-claim' });
        expect(message.HTMLPart).toContain(token);
    });

    it('Should raise an error if Mailjet is not enabled', (done) => {
        jest.spyOn(flags, 'isMailjetEnabled').mockReturnValueOnce(false);
        sendDemoExplorerLink({ data: { email: 'antoine@tryethernal.com', explorerSlug: 'slug' }})
            .catch(error => {
                expect(error.message).toEqual('Mailjet has not been enabled.');
                done();
            });
    });
});
