<!--
    This modal opens for signed-out recipients of a demo claim email.
    It lets the user choose between a Team and an App Chain trial (with the prices stored
    in the database), sign in / sign up, and migrates the demo to a 7-day trial on that plan.
    It has 3 elements:
     - A choice of plan, with price and main limits
     - A form to sign-in / sign-up
     - A confirmation with the plan, its price and the end of the trial
-->
<template>
    <v-dialog v-model="dialog" persistent width="auto" min-width="50%" :fullscreen="isNarrow" scrollable>
        <v-card>
            <v-card-title class="d-flex justify-space-between align-center">
                <h4 id="demo-migration-title">Activate Your Explorer</h4>
                <v-btn color="grey" size="small" variant="text" icon="mdi-close" aria-label="Close" @click="close" />
            </v-card-title>
            <v-card-subtitle class="text-wrap">7-day free trial, no card needed.</v-card-subtitle>
            <v-card-text class="d-flex flex-column ga-4">
                <v-card v-if="explorerId" rounded="lg" border="primary md">
                    <v-card-text class="d-flex flex-column ga-4">
                        <v-alert variant="tonal" text="Your explorer is now ready!" type="success" role="status" />
                        <dl class="trial-summary">
                            <dt>Plan</dt>
                            <dd>{{ selectedPlan.name }} trial, then {{ formatPrice(selectedPlan.price) }} / month</dd>
                            <dt>Trial ends</dt>
                            <dd>{{ trialEndLabel }}</dd>
                        </dl>
                        <p class="mb-0">
                            Add a payment method before {{ trialEndLabel }} to keep syncing. Without one, your explorer stays online but stops synchronizing blocks.
                        </p>
                        <v-btn ref="continueButton" color="primary" @click="goToExplorer()">Continue To Dashboard</v-btn>
                    </v-card-text>
                </v-card>
                <div v-else class="d-flex flex-column flex-md-row ga-4">
                    <div class="flex-grow-1 flex-basis-0">
                        <v-radio-group
                            v-model="selectedPlanSlug"
                            label="Choose your trial plan"
                            class="plan-choice"
                            :disabled="loading"
                            hide-details>
                            <template v-if="plansLoading">
                                <v-skeleton-loader v-for="i in 2" :key="i" type="article" class="mb-2" />
                            </template>
                            <v-alert v-else-if="plansError" density="compact" type="error" variant="tonal">
                                We couldn't load the plans. Close this window and open it again.
                            </v-alert>
                            <template v-else>
                                <div
                                    v-for="plan in plans"
                                    :key="plan.slug"
                                    class="plan-option rounded-lg pa-3 mb-2"
                                    :class="{ 'plan-option--selected': selectedPlanSlug === plan.slug }">
                                    <v-radio :value="plan.slug" :aria-describedby="`plan-limits-${plan.slug}`" density="compact">
                                        <template #label>
                                            <span class="d-flex justify-space-between align-baseline flex-wrap ga-2 w-100">
                                                <span class="font-weight-bold text-body-1">{{ plan.name }}</span>
                                                <span><span class="text-body-1">{{ formatPrice(plan.price) }}</span> / month after the trial</span>
                                            </span>
                                        </template>
                                    </v-radio>
                                    <ul :id="`plan-limits-${plan.slug}`" class="plan-limits text-body-2 text-medium-emphasis">
                                        <li v-for="line in limits(plan)" :key="line">{{ line }}</li>
                                    </ul>
                                </div>
                            </template>
                        </v-radio-group>
                        <p class="text-body-2 text-medium-emphasis mb-0">Already used a trial? You'll pick a plan right after signing in.</p>
                    </div>
                    <v-card rounded="lg" border="primary md" class="flex-grow-1 flex-basis-0 align-self-start">
                        <v-card-text v-if="!mode">
                            <span class="text-primary font-weight-bold">Enter an email to get started</span>
                            <v-form class="mt-4" @submit.prevent="checkEmail">
                                <v-text-field
                                    :rules="[
                                        (value) => !!value || 'Email is required',
                                        (value) => /.+@.+\..+/.test(value) || 'Invalid email'
                                    ]"
                                    label="Email"
                                    type="email"
                                    autocomplete="email"
                                    validate-on="submit"
                                    v-model="email" />
                                <div align="center">
                                    <v-btn variant="flat" color="primary" :disabled="!plansReady" :loading="loading" type="submit">Continue</v-btn>
                                    <p v-if="disabledReason" class="text-body-2 text-medium-emphasis mt-2 mb-0">{{ disabledReason }}</p>
                                </div>
                            </v-form>
                        </v-card-text>
                        <v-card-text v-else>
                            <span v-if="mode == 'signIn'" class="text-primary font-weight-bold">Looks like you already have an account!</span>
                            <span v-else class="text-primary font-weight-bold">Looks like you don't have an account yet!</span>
                            <p class="my-4">
                                <v-icon color="primary">mdi-email</v-icon> {{ email }} | <a href="#" @click.prevent="resetEmail()">Change</a>
                            </p>
                            <v-form v-if="mode == 'signIn'" @submit.prevent="signIn" v-model="valid">
                                <v-alert class="mb-4" density="compact" type="error" v-if="errorMessage" :text="errorMessage" />
                                <v-text-field
                                    :rules="[
                                        (value) => !!value || 'Password is required',
                                    ]"
                                    label="Enter your password to finish the setup"
                                    type="password"
                                    autocomplete="current-password"
                                    v-model="password" />
                                <div align="center">
                                    <v-btn variant="flat" color="primary" :disabled="!valid || !plansReady" :loading="loading" type="submit">Sign in and start {{ selectedPlan.name }} trial</v-btn>
                                </div>
                            </v-form>
                            <v-form v-else @submit.prevent="signUp" v-model="valid">
                                <v-alert class="mb-4" density="compact" type="error" v-if="errorMessage" :text="errorMessage" />
                                <v-text-field
                                    :rules="[
                                        (value) => !!value || 'Password is required',
                                    ]"
                                    label="Enter a password to sign up"
                                    type="password"
                                    autocomplete="new-password"
                                    v-model="password" />
                                <div align="center">
                                    <v-btn variant="flat" color="primary" :disabled="!valid || !plansReady" :loading="loading" type="submit">Sign up and start {{ selectedPlan.name }} trial</v-btn>
                                </div>
                            </v-form>
                        </v-card-text>
                    </v-card>
                </div>
                <v-card rounded="lg" border="primary md">
                    <v-card-text>
                        <span class="text-primary font-weight-bold">Need more time?</span>
                        <p class="mt-2">
                            Get an extended trial by contacting us via <a href="mailto:contact@tryethernal.com">email</a>,
                            <a href="https://t.me/antoinedc" target="_blank">Telegram</a>,
                            <a href="https://discord.gg/jEAprf45jj" target="_blank">Discord</a>,
                            or <a href="https://x.com/tryethernal" target="_blank">X</a>.
                        </p>
                    </v-card-text>
                </v-card>
            </v-card-text>
        </v-card>
    </v-dialog>
</template>
<script setup>
import { ref, computed, defineExpose, inject, nextTick } from 'vue';
import { useDisplay } from 'vuetify';
import { useUserStore } from '@/stores/user';
import { useEnvStore } from '@/stores/env';
import { getTrialPlans, getPlanLimits, formatPrice, DEFAULT_TRIAL_PLAN_SLUG } from '@/lib/trialPlans';

const dialog = ref(false);
const valid = ref(false);
const loading = ref(false);
const email = ref();
const password = ref();
const mode = ref(null);
const jwtToken = ref(null);
const errorMessage = ref(null);
const explorerId = ref(null);
const trialEndsAt = ref(null);
const plans = ref([]);
const plansLoading = ref(false);
const plansError = ref(false);
const selectedPlanSlug = ref(DEFAULT_TRIAL_PLAN_SLUG);
const continueButton = ref(null);

const server = inject('$server');
const envStore = useEnvStore();
const userStore = useUserStore();
const { width } = useDisplay();

const isNarrow = computed(() => width.value < 720);
const plansReady = computed(() => !plansLoading.value && !plansError.value && plans.value.length > 0);
const selectedPlan = computed(() => plans.value.find(plan => plan.slug === selectedPlanSlug.value) || { name: '', price: 0 });
const disabledReason = computed(() => {
    if (plansLoading.value) return 'Waiting for the plans to load.';
    if (!plansReady.value) return 'Plans are needed to continue.';
    return null;
});
const trialEndLabel = computed(() => {
    if (!trialEndsAt.value) return 'in 7 days';
    return new Date(trialEndsAt.value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
});

/**
 * Lists the main limits of a plan, the ones it adds over the plan listed before it.
 * @param {Object} plan - Trial plan from `plans`
 * @returns {string[]} One line per limit
 */
const limits = (plan) => {
    const index = plans.value.indexOf(plan);
    return getPlanLimits(plan, index > 0 ? plans.value[index - 1] : null);
};

/**
 * Loads the Team and App Chain plans the owner can pick from. Shows an error with a retry when they cannot be loaded.
 * @returns {void}
 */
const loadPlans = () => {
    plansLoading.value = true;
    plansError.value = false;
    server.getExplorerPlans()
        .then(({ data }) => {
            plans.value = getTrialPlans(data);
            if (!plans.value.length)
                throw new Error('No trial plan');
            if (!plans.value.some(plan => plan.slug === selectedPlanSlug.value))
                selectedPlanSlug.value = plans.value[0].slug;
        })
        .catch(error => {
            console.log(error);
            plansError.value = true;
        })
        .finally(() => plansLoading.value = false);
};

const open = (_jwtToken) => {
    dialog.value = true;
    jwtToken.value = _jwtToken;
    if (!plansReady.value)
        loadPlans();
}

const close = () => {
    dialog.value = false;
}

const resetEmail = () => {
    email.value = null;
    password.value = null;
    mode.value = null;
    errorMessage.value = null;
}

/**
 * Opens a page of the app, signed in as the user signed in here.
 * The app shows its sign-in page if the hand-off can't be created.
 * @param {string} path - Page of the app to land on
 * @param {string} [explorerToken] - Demo explorer token to carry over
 * @returns {Promise<void>}
 */
const openOnApp = (path, explorerToken) => {
    if (envStore.isOnMainDomain)
        return window.location.assign(path + (explorerToken ? `?explorerToken=${encodeURIComponent(explorerToken)}` : ''));

    const params = new URLSearchParams({ handoff: '1', path });
    if (explorerToken)
        params.set('explorerToken', explorerToken);

    return server.createSigninHandoff()
        .catch(error => console.log(error))
        .then(() => window.location.assign(`//app.${envStore.mainDomain}/auth?${params}`));
};

const goToExplorer = () => openOnApp(`/explorers/${explorerId.value}`);

const checkEmail = async (event) => {
    // Vuetify's submit event resolves with the validation result: the email is validated on submit
    const { valid: emailValid } = await event;
    if (!emailValid)
        return;
    loading.value = true;
    server.checkEmail(email.value)
        .then(() => mode.value = 'signIn')
        .catch(() => mode.value = 'signUp')
        .finally(() => loading.value = false);
};

const migrateExplorer = () => {
    server.migrateDemoExplorer(jwtToken.value, selectedPlanSlug.value)
        .then(({ data }) => {
            explorerId.value = data.explorerId;
            trialEndsAt.value = data.trialEndsAt || null;
            // The success card replaces the form: move focus to its action
            nextTick(() => continueButton.value && continueButton.value.$el.focus());
        })
        .catch(error => {
            errorMessage.value = error.response && error.response.data ? error.response.data : 'Error while migrating explorer. Please retry.';
        })
        .finally(() => loading.value = false);
}

const signIn = () => {
    loading.value = true;
    errorMessage.value = null;
    server.signIn(email.value, password.value)
        .then(({ data: { user }}) => {
            userStore.updateUser(user);
            if (!user.canTrial)
                return openOnApp('/transactions', jwtToken.value);

            migrateExplorer(user.apiToken);
        })
        .catch(error => {
            loading.value = false;
            errorMessage.value = error.response && error.response.data ? error.response.data : 'Error while signing in. Please retry.';
        });
};

const signUp = () => {
    loading.value = true;
    errorMessage.value = null;
    server.signUp(email.value, password.value, undefined, { source: 'demo_migration', flow: 'public' })
        .then(({ data: { user }}) => {
            userStore.updateUser(user);
            migrateExplorer(user.apiToken);
        })
        .catch(error => {
            loading.value = false;
            errorMessage.value = error.response && error.response.data ? error.response.data : 'Error while signing up. Please retry.';
        });
};

defineExpose({
    open
});
</script>
<style scoped>
.plan-option {
    border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.plan-option--selected {
    border: 2px solid rgb(var(--v-theme-primary));
    background-color: rgba(var(--v-theme-primary), 0.08);
    /* keep the content from shifting when the border gets thicker */
    padding: calc(0.75rem - 1px) !important;
}
.plan-limits {
    margin: 0 0 0 2.25rem;
    padding-left: 1rem;
}
.trial-summary {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 0.25rem 1rem;
    margin: 0;
}
.trial-summary dt {
    font-weight: 600;
}
.trial-summary dd {
    margin: 0;
}
.flex-basis-0 {
    flex-basis: 0;
}
</style>
