import { getTrialPlans, getPlanLimits, formatPrice, TRIAL_PLAN_SLUGS, DEFAULT_TRIAL_PLAN_SLUG } from '@/lib/trialPlans';

const starter = { slug: 'free', name: 'Starter', price: 0, capabilities: { txLimit: 0 }};
const team = { slug: 'explorer-150', name: 'Team', price: 150, capabilities: { txLimit: 100000, customDomain: true, nativeToken: true, adsEnabled: false, branding: false, totalSupply: false, statusPage: false }};
const appChain = { slug: 'explorer-500', name: 'App Chain', price: 500, capabilities: { txLimit: 5000000, customDomain: true, nativeToken: true, adsEnabled: false, branding: true, totalSupply: true, statusPage: true }};
const enterprise = { slug: 'enterprise', name: 'Enterprise', price: null, capabilities: {}};

describe('trialPlans', () => {
    it('Should only offer Team and App Chain, cheapest first, with Team preselected', () => {
        expect(getTrialPlans([appChain, enterprise, starter, team]).map(p => p.slug)).toEqual(['explorer-150', 'explorer-500']);
        expect(TRIAL_PLAN_SLUGS).toEqual(['explorer-150', 'explorer-500']);
        expect(DEFAULT_TRIAL_PLAN_SLUG).toEqual('explorer-150');
    });

    it('Should return no plan when the plans are missing', () => {
        expect(getTrialPlans(null)).toEqual([]);
        expect(getTrialPlans([starter])).toEqual([]);
    });

    it('Should list what Team includes from its capabilities', () => {
        expect(getPlanLimits(team)).toEqual([
            '100,000 transactions a month',
            'Your own domain',
            'Your native token symbol',
            'No ads'
        ]);
    });

    it('Should list App Chain as everything in Team plus what is new', () => {
        expect(getPlanLimits(appChain, team)).toEqual([
            '5,000,000 transactions a month',
            'Everything in Team',
            'Your logo, colors and fonts',
            'Status page and total supply'
        ]);
    });

    it('Should follow the stored limits, not fixed text', () => {
        expect(getPlanLimits({ ...team, capabilities: { ...team.capabilities, txLimit: 250000, customDomain: false }})[0]).toEqual('250,000 transactions a month');
        expect(getPlanLimits({ ...team, capabilities: { ...team.capabilities, customDomain: false }})).not.toContain('Your own domain');
    });

    it('Should format prices', () => {
        expect(formatPrice(150)).toEqual('$150');
        expect(formatPrice(1500)).toEqual('$1,500');
    });
});
