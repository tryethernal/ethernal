import SyncStoppedNotice from '@/components/SyncStoppedNotice.vue';

describe('SyncStoppedNotice.vue', () => {
    it('Should show one line of plain text: no link, no button, no date', () => {
        const wrapper = mount(SyncStoppedNotice);

        expect(wrapper.text()).toEqual('This explorer is not synchronizing blocks.');
        expect(wrapper.find('a').exists()).toBe(false);
        expect(wrapper.find('button').exists()).toBe(false);
    });

    it('Should not be a live region or a dialog: it is static text', () => {
        const html = mount(SyncStoppedNotice).html();

        expect(html).not.toContain('aria-live');
        expect(html).not.toContain('role="alert"');
        expect(html).not.toContain('role="status"');
    });
});
