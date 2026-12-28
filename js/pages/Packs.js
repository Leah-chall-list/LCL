import { store } from '../main.js';

export default {
    template: `
        <main class="page-packs">
            <div class="packs-content">
                <header class="packs-header">
                    <h1>Packs</h1>
                    <label class="packs-search">
                        <span class="visually-hidden">Search packs and levels</span>
                        <input
                            type="search"
                            v-model="search"
                            placeholder="Search packs or levels"
                        >
                    </label>
                </header>
                <p v-if="loadError" class="packs-message packs-error" role="alert">{{ loadError }}</p>
                <p v-else-if="loading" class="packs-message">Loading packs…</p>
                <template v-else>
                    <p v-if="progressError" class="packs-message packs-error" role="alert">{{ progressError }}</p>
                    <div v-if="filteredTiers.length" class="packs-grid">
                        <section
                            v-for="tier in filteredTiers"
                            :key="tier.name"
                            class="tier"
                            :style="{ '--tier-color': tier.color }"
                        >
                            <h2 class="tier-title">{{ tier.name }} Tier</h2>
                            <ul class="pack-list">
                                <li v-for="pack in tier.packs" :key="pack.name" class="pack">
                                    <button
                                        class="pack-toggle"
                                        type="button"
                                        :aria-expanded="isOpen(tier.name, pack.name)"
                                        @click="togglePack(tier.name, pack.name)"
                                    >
                                        <span class="pack-name">{{ pack.name }}</span>
                                        <span class="pack-count">
                                            {{ pack.levels.length ? completedCount(tier.name, pack) + '/' + pack.levels.length : 'No levels' }}
                                        </span>
                                        <span class="pack-progress" aria-hidden="true">
                                            <span :style="{ width: progressPercent(tier.name, pack) + '%' }"></span>
                                        </span>
                                    </button>
                                    <ul v-if="isOpen(tier.name, pack.name)" class="level-list">
                                        <li v-if="!pack.levels.length" class="level-empty">
                                            Add this pack’s levels in its JSON file under <code>data/packs/</code>.
                                        </li>
                                        <li v-for="level in pack.levels" :key="level.id" class="level-item">
                                            <label>
                                                <input
                                                    type="checkbox"
                                                    :checked="isComplete(tier.name, pack.name, level)"
                                                    :disabled="recordPercent(level) >= 100"
                                                    @change="toggleLevel(tier.name, pack.name, level)"
                                                >
                                                <span>{{ level.name }}</span>
                                                <span v-if="recordPercent(level)" class="level-record">
                                                    {{ recordPercent(level) }}% record
                                                </span>
                                            </label>
                                        </li>
                                    </ul>
                                </li>
                            </ul>
                        </section>
                    </div>
                    <p v-else class="packs-message">
                        {{ search ? 'No packs or levels match your search.' : 'No packs have been added yet. Add a pack file and list it in data/packs/_list.json.' }}
                    </p>
                </template>
            </div>
        </main>
    `,
    data: () => ({
        tiers: [],
        loading: true,
        loadError: '',
        progressError: '',
        search: '',
        openPackKey: '',
        completed: {},
    }),
    computed: {
        filteredTiers() {
            const query = this.search.trim().toLowerCase();
            if (!query) return this.tiers;

            return this.tiers
                .map((tier) => ({
                    ...tier,
                    packs: tier.packs.filter((pack) =>
                        pack.name.toLowerCase().includes(query) ||
                        pack.levels.some(
                            (level) =>
                                level.name.toLowerCase().includes(query) ||
                                level.id.toLowerCase().includes(query),
                        ),
                    ),
                }))
                .filter((tier) => tier.packs.length > 0);
        },
    },
    async mounted() {
        try {
            const index = await fetchJson('/data/packs/_list.json', 'Pack index');
            if (!Array.isArray(index.tiers) || !index.tiers.every(isValidTier)) {
                throw new Error('Packs could not be loaded: check the format of data/packs/_list.json.');
            }
            this.tiers = await Promise.all(
                index.tiers.map(async (tier) => ({
                    name: tier.name,
                    color: tier.color,
                    packs: await Promise.all(
                        tier.packs.map(async (file) => {
                            const path = `/data/packs/${file}.json`;
                            const pack = await fetchJson(path, `Pack "${file}"`);
                            if (!isValidPack(pack)) {
                                throw new Error(`Pack "${file}" has an invalid format.`);
                            }
                            return {
                                name: pack.Name,
                                levels: await Promise.all(
                                    pack.Levels.map(async (reference) => {
                                        const id = normalizeLevelReference(reference);
                                        const level = await fetchJson(
                                            `/data/${encodeURIComponent(id)}.json`,
                                            `Level "${reference}" in pack "${pack.Name}"`,
                                        );
                                        if (!level || typeof level.name !== 'string') {
                                            throw new Error(`Level "${reference}" has an invalid format.`);
                                        }
                                        return {
                                            id,
                                            name: level.name,
                                            records: Array.isArray(level.records) ? level.records : [],
                                        };
                                    }),
                                ),
                            };
                        }),
                    ),
                })),
            );
        } catch (error) {
            this.loadError = error.message || 'Packs could not be loaded.';
        }

        try {
            const savedProgress = localStorage.getItem('packs-progress');
            if (savedProgress) {
                const parsedProgress = JSON.parse(savedProgress);
                if (parsedProgress && typeof parsedProgress === 'object' && !Array.isArray(parsedProgress)) {
                    this.completed = Object.fromEntries(
                        Object.entries(parsedProgress).filter(([, value]) => typeof value === 'boolean'),
                    );
                } else {
                    throw new Error('Saved pack progress has an invalid format.');
                }
            }
        } catch (error) {
            this.progressError = `${error.message || 'Saved pack progress could not be loaded.'} Progress will not be saved until this is fixed.`;
        }

        this.loading = false;
    },
    methods: {
        packKey(tierName, packName) {
            return `${tierName}/${packName}`;
        },
        isOpen(tierName, packName) {
            return this.openPackKey === this.packKey(tierName, packName);
        },
        togglePack(tierName, packName) {
            const key = this.packKey(tierName, packName);
            this.openPackKey = this.openPackKey === key ? '' : key;
        },
        levelKey(tierName, packName, level) {
            const account = store.user ? store.user.username.toLowerCase() : 'guest';
            return JSON.stringify([account, tierName, packName, level]);
        },
        isComplete(tierName, packName, level) {
            return (
                this.recordPercent(level) >= 100 ||
                this.completed[this.levelKey(tierName, packName, level.id)] === true
            );
        },
        recordPercent(level) {
            const username = store.user?.username.toLowerCase();
            if (!username) return 0;

            return level.records.reduce((highest, record) => {
                if (
                    typeof record.user === 'string' &&
                    record.user.toLowerCase() === username
                ) {
                    return Math.max(highest, Number(record.percent) || 0);
                }
                return highest;
            }, 0);
        },
        completedCount(tierName, pack) {
            return pack.levels.filter((level) => this.isComplete(tierName, pack.name, level)).length;
        },
        progressPercent(tierName, pack) {
            return pack.levels.length
                ? (this.completedCount(tierName, pack) / pack.levels.length) * 100
                : 0;
        },
        toggleLevel(tierName, packName, level) {
            if (this.progressError || this.recordPercent(level) >= 100) return;

            const key = this.levelKey(tierName, packName, level.id);
            const previousValue = this.completed[key] === true;
            this.completed[key] = !previousValue;
            try {
                localStorage.setItem('packs-progress', JSON.stringify(this.completed));
            } catch (error) {
                this.completed[key] = previousValue;
                this.progressError = `${error.message || 'Pack progress could not be saved.'} Check your browser storage settings.`;
            }
        },
    },
};

function isValidTier(tier) {
    return (
        tier &&
        typeof tier.name === 'string' &&
        typeof tier.color === 'string' &&
        Array.isArray(tier.packs) &&
        tier.packs.every((file) => typeof file === 'string' && /^[a-z0-9-]+$/.test(file))
    );
}

function isValidPack(pack) {
    return (
        pack &&
        typeof pack.Name === 'string' &&
        Array.isArray(pack.Levels) &&
        pack.Levels.every((level) => normalizeLevelReference(level) !== null)
    );
}

function normalizeLevelReference(reference) {
    if (typeof reference !== 'string') return null;
    const id = reference.endsWith('.json') ? reference.slice(0, -5) : reference;
    if (!id || id === '.' || id === '..' || /[\\/]/.test(id)) return null;
    return id;
}

async function fetchJson(path, label) {
    let response;
    try {
        response = await fetch(path);
    } catch (error) {
        throw new Error(`${label} request failed for ${path}: ${error.message}`);
    }

    if (!response.ok) {
        throw new Error(`${label} could not be loaded from ${path} (HTTP ${response.status}).`);
    }

    try {
        return await response.json();
    } catch {
        const contentType = response.headers.get('content-type') || 'unknown content type';
        throw new Error(
            `${label} at ${path} returned invalid JSON (${contentType}). Check that the pack data files are deployed at this path.`,
        );
    }
}
