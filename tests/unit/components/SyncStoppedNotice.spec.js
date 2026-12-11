import { h } from 'vue';
import { VLayout } from 'vuetify/components';
import SyncStoppedNotice from '@/components/SyncStoppedNotice.vue';

// A system bar is a layout item: it needs a layout around it, as the app provides
const mountNotice = () => mount({ render: () => h(VLayout, null, () => h(SyncStoppedNotice)) });

describe('SyncStoppedNotice.vue', () => {
    it('Should show one line of plain text: no link, no button, no date', () => {
        const wrapper = mountNotice();

        expect(wrapper.text()).toEqual('This explorer is not synchronizing blocks.');
        expect(wrapper.find('a').exists()).toBe(false);
        expect(wrapper.find('button').exists()).toBe(false);
    });

    it('Should not be a live region or a dialog: it is static text', () => {
        const html = mountNotice().html();

        expect(html).not.toContain('aria-live');
        expect(html).not.toContain('role="alert"');
        expect(html).not.toContain('role="status"');
    });
});
