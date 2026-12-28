import { store } from '../store.js';

export default {
    template: `
        <main class="auth-result-page">
            <section class="auth-dialog">
                <h1>Email verification</h1>
                <p v-if="loading">Verifying your email…</p>
                <p v-else-if="error" class="auth-error" role="alert">{{ error }}</p>
                <p v-else class="auth-success" role="status">{{ message }}</p>
                <router-link class="auth-primary auth-result-link" to="/">Return to LCL</router-link>
            </section>
        </main>
    `,
    data: () => ({
        loading: true,
        error: '',
        message: '',
    }),
    async mounted() {
        const token = this.$route.query.token;
        if (typeof token !== 'string' || !token) {
            this.error = 'This verification link is invalid or expired.';
            this.loading = false;
            return;
        }

        try {
            const response = await fetch('/api/auth/verify-email', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || 'Email verification failed.');
            if (result.user) store.user = result.user;
            this.message = 'Your recovery email is verified.';
            await store.refreshUser();
        } catch (error) {
            this.error = error.message || 'Email verification failed.';
        } finally {
            this.loading = false;
        }
    },
};
