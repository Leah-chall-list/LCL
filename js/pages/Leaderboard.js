import { fetchLeaderboard } from '../content.js';
import { localize } from '../util.js';

import Spinner from '../components/Spinner.js';

export default {
    components: {
        Spinner,
    },
    data: () => ({
        leaderboard: [],
        loading: true,
        selected: 0,
        profileUser: '',
        err: [],
    }),
    template: `
        <main v-if="loading">
            <Spinner></Spinner>
        </main>
        <main v-else class="page-leaderboard-container">
            <div class="page-leaderboard">
                <div class="error-container">
                    <p class="error" v-if="err.length > 0">
                        Leaderboard may be incorrect, as the following levels could not be loaded: {{ err.join(', ') }}
                    </p>
                </div>
                <div class="board-container">
                    <table class="board">
                        <tr v-for="(ientry, i) in leaderboard">
                            <td class="user" :class="{ 'active': selected == i }">
                            <button @click="selectEntry(i)" :class="{ 'top-three': i < 3 }">
                                    <span class="rank type-label-lg">#{{ i + 1 }}</span>
                                    <span class="user-name type-label-lg">{{ ientry.user }}</span>
                                    <span class="total type-label-lg">{{ localize(ientry.total) }}</span>
                                </button>
                            </td>
                        </tr>
                    </table>
                </div>
                <div class="player-container">
                    <div class="player">
                        <div class="player-header">
                            <div>
                                <p class="player-rank">{{ profileRank }}</p>
                                <h1>{{ entry.user }}</h1>
                            </div>
                            <div class="player-total">
                                <span>Total points</span>
                                <strong>{{ localize(entry.total) }}</strong>
                            </div>
                        </div>
                        <p v-if="profileIsEmpty" class="profile-empty">
                            No records have been submitted for this name yet.
                        </p>
                        <section class="achievement-section" v-if="entry.verified.length > 0">
                            <div class="achievement-heading">
                                <h2>Verified</h2>
                                <span>{{ entry.verified.length }}</span>
                            </div>
                            <table class="table">
                                <tr v-for="score in entry.verified">
                                    <td class="rank"><p>#{{ score.rank }}</p></td>
                                    <td class="level">
                                        <a class="type-label-lg" target="_blank" :href="score.link">{{ score.level }}</a>
                                    </td>
                                    <td class="score"><p>+{{ localize(score.score) }}</p></td>
                                </tr>
                            </table>
                        </section>
                        <section class="achievement-section" v-if="entry.completed.length > 0">
                            <div class="achievement-heading">
                                <h2>Completed</h2>
                                <span>{{ entry.completed.length }}</span>
                            </div>
                            <table class="table">
                                <tr v-for="score in entry.completed">
                                    <td class="rank"><p>#{{ score.rank }}</p></td>
                                    <td class="level">
                                        <a class="type-label-lg" target="_blank" :href="score.link">{{ score.level }}</a>
                                    </td>
                                    <td class="score"><p>+{{ localize(score.score) }}</p></td>
                                </tr>
                            </table>
                        </section>
                        <section class="achievement-section" v-if="entry.progressed.length > 0">
                            <div class="achievement-heading">
                                <h2>Progressed</h2>
                                <span>{{ entry.progressed.length }}</span>
                            </div>
                            <table class="table">
                                <tr v-for="score in entry.progressed">
                                    <td class="rank"><p>#{{ score.rank }}</p></td>
                                    <td class="level">
                                        <a class="type-label-lg" target="_blank" :href="score.link">{{ score.percent }}% {{ score.level }}</a>
                                    </td>
                                    <td class="score"><p>+{{ localize(score.score) }}</p></td>
                                </tr>
                            </table>
                        </section>
                    </div>
                </div>
            </div>
        </main>
    `,
    computed: {
        entry() {
            if (this.profileUser) {
                return this.leaderboard.find(
                    (item) => item.user.toLowerCase() === this.profileUser.toLowerCase(),
                ) || emptyEntry(this.profileUser);
            }
            return this.leaderboard[this.selected] || emptyEntry('');
        },
        profileRank() {
            const index = this.leaderboard.findIndex(
                (item) => item.user.toLowerCase() === this.entry.user.toLowerCase(),
            );
            return index === -1 ? 'Unranked' : `#${index + 1}`;
        },
        profileIsEmpty() {
            return (
                this.entry.verified.length === 0 &&
                this.entry.completed.length === 0 &&
                this.entry.progressed.length === 0
            );
        },
    },
    watch: {
        '$route.query.user'() {
            this.syncRouteProfile();
        },
    },
    async mounted() {
        const [leaderboard, err] = await fetchLeaderboard();
        this.leaderboard = leaderboard || [];
        this.err = err;
        this.syncRouteProfile();
        this.loading = false;
    },
    methods: {
        localize,
        syncRouteProfile() {
            const queryUser = this.$route.query.user;
            this.profileUser = typeof queryUser === 'string' ? queryUser : '';
            if (this.profileUser) {
                this.selected = this.leaderboard.findIndex(
                    (item) => item.user.toLowerCase() === this.profileUser.toLowerCase(),
                );
            } else if (this.selected < 0 || this.selected >= this.leaderboard.length) {
                this.selected = 0;
            }
        },
        selectEntry(index) {
            this.selected = index;
            this.profileUser = '';
            if (this.$route.query.user) {
                this.$router.replace({ path: '/leaderboard' });
            }
        },
    },
};

function emptyEntry(user) {
    return {
        user,
        total: 0,
        verified: [],
        completed: [],
        progressed: [],
    };
}
