export default {
    template: `
        <main class="auth-result-page">
            <section class="auth-dialog">
                <h1>Reset password</h1>
                <form v-if="!complete" class="auth-form" @submit.prevent="submit">
                    <label>
                        New password
                        <input
                            v-model="password"
                            type="password"
                            autocomplete="new-password"
                            minlength="8"
                            maxlength="128"
                            required
                        >
                    </label>
                    <label>
                        Confirm new password
                        <input
                            v-model="confirmation"
                            type="password"
                            autocomplete="new-password"
                            minlength="8"
                            maxlength="128"
                            required
                        >
                    </label>
                    <p v-if="error" class="auth-error" role="alert">{{ error }}</p>
                    <button class="auth-primary" type="submit" :disabled="loading">
                        {{ loading ? 'Please wait…' : 'Save new password' }}
                    </button>
                </form>
                <template v-else>
                    <p class="auth-success" role="status">Your password has been changed. You can now log in.</p>
                    <router-link class="auth-primary auth-result-link" to="/">Return to LCL</router-link>
                </template>
            </section>
        </main>
    `,
    data: () => ({
        password: '',
        confirmation: '',
        loading: false,
        complete: false,
        error: '',
    }),
    methods: {
        async submit() {
            this.error = '';
            if (this.password !== this.confirmation) {
                this.error = 'The passwords do not match.';
                return;
            }
            const token = this.$route.query.token;
            if (typeof token !== 'string' || !token) {
                this.error = 'This recovery link is invalid or expired.';
                return;
            }

            this.loading = true;
            try {
                const response = await fetch('/api/auth/reset-password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ token, password: this.password }),
                });
                const result = await response.json();
                if (!response.ok) throw new Error(result.error || 'Password reset failed.');
                this.complete = true;
                this.password = '';
                this.confirmation = '';
            } catch (error) {
                this.error = error.message || 'Password reset failed.';
            } finally {
                this.loading = false;
            }
        },
    },
};
