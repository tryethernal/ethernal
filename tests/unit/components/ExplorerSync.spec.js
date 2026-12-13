import flushPromises from 'flush-promises';

import ExplorerSync from '@/components/ExplorerSync.vue';

describe('ExplorerSync.vue', () => {
    it('Should display that sync is active', async () => {
        vi.spyOn(server, 'getExplorerSyncStatus').mockResolvedValueOnce({ data: { status: 'online' }});
        const wrapper = mount(ExplorerSync, {
            props: {
                explorer: {
                    id: 1,
                    stripeSubscription: {}
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display that sync is inactive', async () => {
        vi.spyOn(server, 'getExplorerSyncStatus').mockResolvedValueOnce({ data: { status: 'stopped' }});
        const wrapper = mount(ExplorerSync, {
            props: {
                explorer: {
                    id: 1,
                    stripeSubscription: {}
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display that sync is starting', async () => {
        vi.spyOn(server, 'getExplorerSyncStatus').mockResolvedValueOnce({ data: { status: 'launching' }});
        const wrapper = mount(ExplorerSync, {
            props: {
                explorer: {
                    id: 1,
                    stripeSubscription: {}
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display that sync is stopping', async () => {
        vi.spyOn(server, 'getExplorerSyncStatus').mockResolvedValueOnce({ data: { status: 'stopping' }});
        const wrapper = mount(ExplorerSync, {
            props: {
                explorer: {
                    id: 1,
                    stripeSubscription: {}
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display unknown status', async () => {
        vi.spyOn(server, 'getExplorerSyncStatus').mockResolvedValueOnce({ data: { status: 'unknown' }});
        const wrapper = mount(ExplorerSync, {
            props: {
                explorer: {
                    id: 1,
                    stripeSubscription: {}
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display unreachable status', async () => {
        vi.spyOn(server, 'getExplorerSyncStatus').mockResolvedValueOnce({ data: { status: 'unreachable' }});
        const wrapper = mount(ExplorerSync, {
            props: {
                explorer: {
                    id: 1,
                    stripeSubscription: {}
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display quota reached status', async () => {
        vi.spyOn(server, 'getExplorerSyncStatus').mockResolvedValueOnce({ data: { status: 'transactionQuotaReached' }});
        const wrapper = mount(ExplorerSync, {
            props: {
                explorer: {
                    id: 1,
                    stripeSubscription: {}
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should display no subscription status', async () => {
        vi.spyOn(server, 'getExplorerSyncStatus').mockResolvedValueOnce({ data: { status: 'unreachable' }});
        const wrapper = mount(ExplorerSync, {
            props: {
                explorer: {
                    id: 1
                }
            }
        });
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should start sync', async () => {
        vi.spyOn(server, 'startExplorerSync').mockResolvedValueOnce();
        vi.spyOn(server, 'getExplorerSyncStatus')
            .mockResolvedValueOnce({ data: { status: 'stopped' }})
            .mockResolvedValueOnce({ data: { status: 'online' }});

        const wrapper = mount(ExplorerSync, {
            props: {
                explorer: {
                    id: 1,
                    stripeSubscription: {}
                }
            }
        });
        await flushPromises();

        await wrapper.find('button').trigger('click');
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    it('Should stop sync', async () => {
        vi.spyOn(server, 'stopExplorerSync').mockResolvedValueOnce();
        vi.spyOn(server, 'getExplorerSyncStatus')
            .mockResolvedValueOnce({ data: { status: 'online' }})
            .mockResolvedValueOnce({ data: { status: 'stopped' }});

        const wrapper = mount(ExplorerSync, {
            props: {
                explorer: {
                    id: 1,
                    stripeSubscription: {}
                }
            }
        });
        await flushPromises();

        await wrapper.find('button').trigger('click');
        await flushPromises();

        expect(wrapper.html()).toMatchSnapshot();
    });

    describe('explorer that stopped syncing (no subscription)', () => {
        it('Should say it is not synchronizing and tell to choose a plan, with Start Sync disabled', async () => {
            vi.spyOn(server, 'getExplorerSyncStatus').mockResolvedValueOnce({ data: { status: 'stopped' }});
            const wrapper = mount(ExplorerSync, {
                props: { explorer: { id: 1, stripeSubscription: null, syncStoppedAt: '2026-12-18T10:00:00.000Z' }}
            });
            await flushPromises();

            expect(wrapper.text()).toContain('Your explorer is not synchronizing blocks.');
            expect(wrapper.text()).toContain('Choose a plan to resume syncing.');
            expect(wrapper.text()).not.toContain('once a subscription has been started');
            expect(wrapper.find('button').attributes('disabled')).toBeDefined();
        });

        it('Should keep the old message for an explorer that is switched off without the marker', async () => {
            vi.spyOn(server, 'getExplorerSyncStatus').mockResolvedValueOnce({ data: { status: 'stopped' }});
            const wrapper = mount(ExplorerSync, {
                props: { explorer: { id: 1, stripeSubscription: null, syncStoppedAt: null }}
            });
            await flushPromises();

            expect(wrapper.text()).toContain('Synchronization will become available once a subscription has been started.');
            expect(wrapper.text()).not.toContain('Choose a plan to resume syncing.');
        });
    });

    it('Should stop polling for the "online" status when unmounted', async () => {
        vi.clearAllTimers();
        const getStatus = vi.spyOn(server, 'getExplorerSyncStatus').mockResolvedValue({ data: { status: 'launching' }});
        vi.spyOn(server, 'startExplorerSync').mockResolvedValueOnce({});
        const wrapper = mount(ExplorerSync, {
            props: {
                explorer: {
                    id: 1,
                    stripeSubscription: {}
                }
            }
        });
        await flushPromises();

        wrapper.vm.startSync();
        await flushPromises();
        expect(vi.getTimerCount()).toBe(1);
        const callsBeforeUnmount = getStatus.mock.calls.length;

        wrapper.unmount();
        expect(vi.getTimerCount()).toBe(0);

        vi.advanceTimersByTime(5000);
        expect(getStatus).toHaveBeenCalledTimes(callsBeforeUnmount);
    });

    it('Should stop polling for the "stopped" status when unmounted', async () => {
        vi.clearAllTimers();
        const getStatus = vi.spyOn(server, 'getExplorerSyncStatus').mockResolvedValue({ data: { status: 'online' }});
        vi.spyOn(server, 'stopExplorerSync').mockResolvedValueOnce({});
        const wrapper = mount(ExplorerSync, {
            props: {
                explorer: {
                    id: 1,
                    stripeSubscription: {}
                }
            }
        });
        await flushPromises();

        wrapper.vm.stopSync();
        await flushPromises();
        expect(vi.getTimerCount()).toBe(1);
        const callsBeforeUnmount = getStatus.mock.calls.length;

        wrapper.unmount();
        expect(vi.getTimerCount()).toBe(0);

        vi.advanceTimersByTime(5000);
        expect(getStatus).toHaveBeenCalledTimes(callsBeforeUnmount);
    });

    it('Should not schedule another poll when a pending status request resolves after unmount', async () => {
        vi.clearAllTimers();
        let resolveStatus;
        vi.spyOn(server, 'getExplorerSyncStatus')
            .mockResolvedValueOnce({ data: { status: 'stopped' }})
            .mockImplementationOnce(() => new Promise(resolve => { resolveStatus = resolve; }));
        vi.spyOn(server, 'startExplorerSync').mockResolvedValueOnce({});
        const wrapper = mount(ExplorerSync, {
            props: {
                explorer: {
                    id: 1,
                    stripeSubscription: {}
                }
            }
        });
        await flushPromises();

        wrapper.vm.startSync();
        await flushPromises();
        expect(vi.getTimerCount()).toBe(0);

        wrapper.unmount();
        resolveStatus({ data: { status: 'launching' }});
        await flushPromises();
        expect(vi.getTimerCount()).toBe(0);
    });
});
