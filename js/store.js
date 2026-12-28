export const store = Vue.reactive({
    dark: JSON.parse(localStorage.getItem('dark')) || false,
    user: null,
    authOpen: false,
    authError: '',
    toggleDark() {
        this.dark = !this.dark;
        localStorage.setItem('dark', JSON.stringify(this.dark));
    },
    async refreshUser() {
        try {
            const response = await fetch('/api/auth/me');
            if (response.status === 401) {
                this.user = null;
                return;
            }
            if (!response.ok) {
                throw new Error(`Account service returned HTTP ${response.status}.`);
            }
            const result = await response.json();
            if (!result.user || typeof result.user.username !== 'string') {
                throw new Error('Account service returned an invalid response.');
            }
            this.user = result.user;
        } catch (error) {
            this.authError = `Could not connect to the account service. Start the site with npm start. ${error.message}`;
        }
    },
});
