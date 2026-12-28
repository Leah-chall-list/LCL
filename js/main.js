import routes from './routes.js';
import AuthModal from './components/AuthModal.js';
import { store } from './store.js';

export { store };

const app = Vue.createApp({
    components: { AuthModal },
    data: () => ({ store }),
});
const router = VueRouter.createRouter({
    history: VueRouter.createWebHashHistory(),
    routes,
});

app.use(router);

app.mount('#app');
store.refreshUser();
