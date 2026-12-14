import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const APPTEKA = "https://appteka.store";
const WORKER_URL = (process.env.WORKER_URL || "https://api-aokaze.zhyllanfyllah.my.id").replace(/\/+$/, "");
const USER_ID = Number(process.env.APPTEKA_USER_ID || 546680);
const OUT_FILE = process.env.OUT_FILE || "data/apps.json";
const PAGE_DIR = process.env.PAGE_DIR || "app";
const SITEMAP_DIR = process.env.SITEMAP_DIR || "sitemaps";
const SITEMAP_INDEX_FILE = process.env.SITEMAP_INDEX_FILE || "sitemap_index.xml";
const MAX_APPS = Number(process.env.MAX_APPS || 200);
const MAX_VERSIONS = Number(process.env.MAX_VERSIONS || 20);
const CONCURRENCY = 3;
const OVERRIDE_DIR = "apps";
const STORE_URL = "https://aokaze-studio.github.io";
const LOGO = "https://cdn.zhyllanfyllah.my.id/cdn/privite/assets/aokaze-studio/aokaze-1-8-bgr.svg";
const FAVICON = "https://cdn.zhyllanfyllah.my.id/cdn/privite/assets/aokaze-studio/favicon.svg";
const MATERIAL_CSS = "https://cdn.zhyllanfyllah.my.id/cdn/public/css/materialZ/1.0.0.css?v=1.2.0";
const MATERIAL_JS = "https://cdn.zhyllanfyllah.my.id/cdn/public/js/materialZ/1.0.0.js?v=1.1.0";
const ICONS_CSS = "https://cdn.zhyllanfyllah.my.id/cdn/public/css/all-icons/1.0.0.css?v=1.0.0";
const AOKAZE_CSS = "https://cdn.zhyllanfyllah.my.id/cdn/privite/css/aokaze-studio/1.0.0.css?v=1.8.0";
const AOKAZE_JS = "https://cdn.zhyllanfyllah.my.id/cdn/privite/js/aokaze-studio/1.0.0.js?v=1.4.0";

const OVERRIDE_KEYS = [
    "label",
    "category",
    "description",
    "whats_new",
    "screenshots",
    "source_url",
    "hidden",
    "featured",
];

function log(...args) {
    console.log("[build-apps]", ...args);
}

function workerUrl(route) {
    return `${WORKER_URL}${route}`;
}

function endpointUrl(url) {
    return workerUrl(`/endpoint?endpoint=${encodeURIComponent(url)}`);
}

async function fetchJson(url, attempt = 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);

    try {
        const response = await fetch(url, { headers: { Accept: "application/json" } });
        const text = await response.text();

        if (!response.ok) {
            throw new Error(`HTTP ${response.status} untuk ${url}`);
        }
        if (text.trim().startsWith("<")) {
            throw new Error(`Respons bukan JSON dari ${url}`);
        }

        return JSON.parse(text);
    } catch (error) {
        if (attempt >= 3) {
            throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 900 * attempt));
        return fetchJson(url, attempt + 1);
    } finally {
        clearTimeout(timer);
    }
}

function categoryName(category) {
    if (!category) {
        return "Other";
    }
    if (typeof category === "string") {
        return category;
    }
    if (category.name) {
        return category.name.en || category.name.id || "Other";
    }
    return "Other";
}

function cleanPermissions(permissions) {
    if (!Array.isArray(permissions)) {
        return [];
    }

    const seen = new Set();
    const result = [];

    for (const permission of permissions) {
        const name = String(permission || "")
            .replace(/^android\.permission\./, "")
            .trim();
        if (!name || seen.has(name)) {
            continue;
        }
        seen.add(name);
        result.push(name);
    }

    return result;
}

function dedupeByPackage(entries) {
    const byPackage = new Map();

    for (const entry of entries) {
        if (!entry || !entry.package) {
            continue;
        }
        const existing = byPackage.get(entry.package);
        if (!existing || Number(entry.ver_code || 0) > Number(existing.ver_code || 0)) {
            byPackage.set(entry.package, entry);
        }
    }

    return Array.from(byPackage.values());
}

function versionSlug(value, versionCode) {
    const slug = String(value || "")
        .trim()
        .replace(/[^A-Za-z0-9._-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40);
    return slug || `build-${versionCode || 0}`;
}

function packagePath(app) {
    return `${PAGE_DIR}/pkg/${app.package}`;
}

function pagePath(app, version) {
    return `${packagePath(app)}/${version.slug}/`;
}

function esc(value) {
    return String(value === null || value === undefined ? "" : value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function formatSize(bytes) {
    const size = Number(bytes);
    if (!size || size < 0) {
        return "—";
    }
    if (size >= 1048576) {
        return (size / 1048576).toFixed(2) + " MB";
    }
    return Math.max(1, Math.round(size / 1024)) + " KB";
}

function formatNum(value) {
    const num = Number(value);
    return isFinite(num) ? num.toLocaleString("en-US") : "0";
}

function formatDate(seconds) {
    const ts = Number(seconds);
    if (!ts) {
        return "—";
    }
    return new Date(ts * 1000).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
    });
}

function linkExpiry(url, fallback) {
    const match = /[?&]e=(\d{9,})/.exec(String(url || ""));
    if (match) {
        return Number(match[1]);
    }
    return Number(fallback) || 0;
}

function formatDateTime(seconds) {
    const ts = Number(seconds);
    if (!ts) {
        return "";
    }
    return new Date(ts * 1000).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Jakarta",
    });
}

function icon(name) {
    return `<span class="ic ic-${name}" aria-hidden="true"></span>`;
}

function chip(iconName, text) {
    return `<span class="ak-chip">${icon(iconName)}${esc(text)}</span>`;
}

function infoRow(iconName, label, value, extraClass = "") {
    return (
        `<div class="ak-kv__row">` +
        `<span class="ak-kv__label">${icon(iconName)}${esc(label)}</span>` +
        `<span class="ak-kv__value ${extraClass}">${esc(value)}</span>` +
        `</div>`
    );
}

function card(titleIcon, title, body) {
    return `<div class="ak-card"><h2 class="ak-card__title">${icon(titleIcon)}${title}</h2>${body}</div>`;
}

function permissionsHtml(app) {
    if (!app.permissions.length) {
        return "";
    }
    const tags = app.permissions.map((permission) => `<span class="ak-tag">${esc(permission)}</span>`).join("");
    return card("shield", "Permissions", `<div class="ak-tags">${tags}</div>`);
}

function versionsHtml(app, current, latest) {
    if (!app.versions.length) {
        return "";
    }

    const rows = app.versions
        .map((version) => {
            const isCurrent = version.slug === current.slug;
            const isLatest = version.slug === latest.slug;
            const label = isLatest ? "Latest" : "Open";
            return (
                `<a class="ak-version${isCurrent ? " is-current" : ""}" href="../${esc(version.slug)}/">` +
                `<span>v${esc(version.version || "—")} <small>(${esc(version.version_code || "—")})</small></span>` +
                `<small>${esc(label)} · ${esc(formatNum(version.downloads))} downloads</small>` +
                `</a>`
            );
        })
        .join("");

    return card("branch", "Version", `<div class="ak-versions">${rows}</div>`);
}

function screenshotsHtml(app) {
    if (!app.screenshots.length) {
        return "";
    }
    const shots = app.screenshots
        .map((src, index) => {
            return (
                `<button class="ak-shot" type="button" data-index="${index}" aria-label="Open screenshot ${index + 1}">` +
                `<img src="${esc(src)}" alt="Screenshot ${index + 1}" loading="lazy" decoding="async">` +
                `</button>`
            );
        })
        .join("");
    return card("images", "Screenshots", `<div class="ak-shots" id="akShots">${shots}</div>`);
}

function whatsNewHtml(app) {
    if (!app.whats_new) {
        return "";
    }
    return card("sparkles", "What's new", `<p class="ak-prose">${esc(app.whats_new)}</p>`);
}

function infoHtml(app, version) {
    const security =
        app.security && app.security !== "unknown" ? (app.security === "safe" ? "Safe" : app.security) : "—";
    const securityClass =
        app.security === "safe" ? "is-safe" : app.security && app.security !== "unknown" ? "is-bad" : "";

    return (
        infoRow("cube", "Size", formatSize(app.size)) +
        infoRow("branch", "Version", version.version ? "v" + version.version : "—") +
        infoRow("branch", "Version code", version.version_code ? String(version.version_code) : "—") +
        infoRow("arrow-down", "Downloads", formatNum(version.downloads)) +
        infoRow("android", "Android", app.android || "—") +
        infoRow("chip", "Min SDK", app.min_sdk ? String(app.min_sdk) : "—") +
        infoRow("code", "Architecture", (app.abi || []).join(", ") || "—") +
        infoRow("tag", "Category", app.category || "—") +
        infoRow("shield", "Security", security, securityClass) +
        infoRow("calendar", "Released", formatDate(app.updated)) +
        (app.sha1 ? infoRow("finger-print", "SHA1", String(app.sha1).slice(0, 16) + "…") : "")
    );
}

function appPage(app, version, latest, year) {
    const title = app.label || app.package;
    const description = (app.description || `${title} — Android app by Aokaze Studio.`).slice(0, 160);

    const chips =
        chip("branch", version.version ? "v" + version.version : "—") +
        chip("download", formatSize(app.size)) +
        chip("arrow-down", formatNum(version.downloads) + " downloads") +
        chip("tag", app.category || "App") +
        (app.android ? chip("android", "Android " + app.android) : "") +
        (app.rating > 0 ? chip("star", Number(app.rating).toFixed(1) + " (" + formatNum(app.rate_count) + ")") : "");

    const olderNote =
        version.slug === latest.slug
            ? ""
            : `<p class="ak-version-note">${icon("branch")}This is an older version. <a href="../${esc(latest.slug)}/">Open latest v${esc(latest.version || "—")}</a></p>`;

    const downloadUrl = version.download_url || version.url || app.appteka_url;
    const expiresAt = Number(version.download_expires) || linkExpiry(downloadUrl, 0);
    const downloadAttrs = version.download_url && expiresAt ? ` data-expires="${expiresAt}"` : "";
    const download =
        `<a class="ak-btn ak-btn--filled ak-download" href="${esc(downloadUrl)}"${downloadAttrs} target="_blank" rel="noopener noreferrer">` +
        `${icon("download")}<span>Download</span></a>`;
    const downloadNote = expiresAt
        ? `<span class="ak-action__note">${icon("time")}Link expires ${esc(formatDateTime(expiresAt))} WIB</span>`
        : "";
    const source = app.source_url
        ? `<a class="ak-source-link" href="${esc(app.source_url)}" target="_blank" rel="noopener noreferrer">` +
          `${icon("github")}<span>Source code</span></a>`
        : "";
    const appteka = `<a class="ak-btn ak-btn--outlined" href="${esc(app.appteka_url)}" target="_blank" rel="noopener noreferrer">` +
        `${icon("appteka")}<span>On Appteka</span></a>`;

    return `<!doctype html>
<html lang="en" class="m3-dark">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="description" content="${esc(description)}">
    <meta name="theme-color" content="#141218">
    <meta name="color-scheme" content="dark">
    <title>${esc(title)} ${esc(version.version ? "v" + version.version : "")} — Aokaze Studio</title>
    <link rel="icon" href="${esc(app.icon || FAVICON)}">
    <link rel="canonical" href="${STORE_URL}/${esc(pagePath(app, version))}">
    <link rel="preconnect" href="https://cdn.zhyllanfyllah.my.id" crossorigin>
    <link rel="preconnect" href="https://appteka.store" crossorigin>
    <link rel="stylesheet" href="${MATERIAL_CSS}">
    <link rel="stylesheet" href="${ICONS_CSS}">
    <link rel="stylesheet" href="${AOKAZE_CSS}">
</head>
<body>
    <header class="ak-header">
        <div class="ak-shell ak-header__inner">
            <a class="ak-brand" href="../../../../index.html" aria-label="Aokaze Studio">
                <img src="${LOGO}" alt="Aokaze Studio" width="94" height="38">
            </a>
        </div>
    </header>

    <main class="ak-main">
        <div class="ak-shell">
            <a class="ak-back" href="../../../../index.html">${icon("chevron-back")}All apps</a>

            <section class="ak-detail-hero">
                <span class="ak-detail-hero__icon">
                    ${app.icon ? `<img src="${esc(app.icon)}" alt="" width="88" height="88" decoding="async">` : icon("android")}
                </span>
                <div class="ak-detail-hero__info">
                    <h1 class="ak-detail-hero__title">${esc(title)}</h1>
                    <p class="ak-detail-hero__pkg">${esc(app.package)}</p>
                    <div class="ak-chips">${chips}</div>
                    ${olderNote}
                    <div class="ak-detail-actions">
                        <div class="ak-action">${download}${downloadNote}</div>
                        ${appteka}
                        ${source}
                    </div>
                </div>
            </section>

            <div class="ak-detail-layout">
                <div>
                    ${card("blog", "About this app", `<p class="ak-prose">${esc(app.description || "No description yet.")}</p>`)}
                    ${whatsNewHtml(app)}
                    ${screenshotsHtml(app)}
                </div>
                <aside>
                    ${card("cube", "Information", `<div class="ak-kv">${infoHtml(app, version)}</div>`)}
                    ${versionsHtml(app, version, latest)}
                    ${permissionsHtml(app)}
                </aside>
            </div>
        </div>
    </main>

    <footer class="ak-footer">
        <div class="ak-shell">
            <div class="ak-footer__bar">
                <p>&copy; ${year} Aokaze Studio. All rights reserved.</p>
                <div class="ak-footer__legal">
                    <a href="https://zhyllanfyllah.my.id/privacy">Privacy</a>
                    <a href="https://zhyllanfyllah.my.id/terms">Terms</a>
                </div>
            </div>
        </div>
    </footer>

    <div class="ak-lightbox" id="akLightbox" role="dialog" aria-modal="true" aria-label="Screenshot" aria-hidden="true">
        <button class="ak-lightbox__btn ak-lightbox__close" id="akLightboxClose" type="button" aria-label="Close screenshot">
            <span class="ic ic-close" aria-hidden="true"></span>
        </button>
        <button class="ak-lightbox__btn" id="akLightboxPrev" type="button" aria-label="Previous screenshot">
            <span class="ic ic-chevron-back" aria-hidden="true"></span>
        </button>
        <figure class="ak-lightbox__figure">
            <img class="ak-lightbox__img" id="akLightboxImg" alt="App screenshot">
            <figcaption class="ak-lightbox__counter" id="akLightboxCounter"></figcaption>
        </figure>
        <button class="ak-lightbox__btn" id="akLightboxNext" type="button" aria-label="Next screenshot">
            <span class="ic ic-chevron" aria-hidden="true"></span>
        </button>
    </div>

    <script src="${MATERIAL_JS}" defer></script>
    <script src="${AOKAZE_JS}" defer></script>
</body>
</html>
`;
}

async function loadOverrides() {
    const overrides = new Map();

    if (!existsSync(OVERRIDE_DIR)) {
        return overrides;
    }

    for (const file of await readdir(OVERRIDE_DIR)) {
        if (!file.endsWith(".json")) {
            continue;
        }

        try {
            const raw = await readFile(path.join(OVERRIDE_DIR, file), "utf8");
            const data = JSON.parse(raw);
            if (data && typeof data.package === "string") {
                overrides.set(data.package, data);
            } else {
                log(`lewati ${file}: tidak ada field "package"`);
            }
        } catch (error) {
            log(`lewati ${file}: ${error.message}`);
        }
    }

    return overrides;
}

function buildApp(entry, info, override) {
    const detail = info && info.info ? info.info : {};
    const meta = (info && info.meta) || {};
    const versions = Array.isArray(info && info.versions) ? info.versions : [];

    const app = {
        package: entry.package,
        app_id: detail.app_id || entry.app_id || "",
        label: detail.label || entry.label || entry.package,
        version: detail.ver_name || entry.ver_name || "",
        version_code: detail.ver_code || entry.ver_code || 0,
        size: detail.size || entry.size || 0,
        downloads: detail.downloads != null ? detail.downloads : entry.downloads || 0,
        rating: Number(meta.rating || entry.rating || 0),
        rate_count: Number(meta.rate_count || 0),
        category: categoryName(meta.category || entry.category),
        android: detail.android || "",
        min_sdk: detail.sdk_version || 0,
        abi: Array.isArray(detail.abi) ? detail.abi : [],
        sha1: detail.sha1 || "",
        updated: detail.time || entry.time || 0,
        icon: detail.icon || entry.icon || "",
        description: String(meta.description || "").trim(),
        whats_new: String(meta.whats_new || "").trim(),
        screenshots: (Array.isArray(meta.screenshots) ? meta.screenshots : [])
            .map((shot) => (shot && (shot.original || shot.preview)) || "")
            .filter(Boolean),
        permissions: cleanPermissions(detail.permissions),
        security: (info && info.security && info.security.verdict) || "unknown",
        download_url: (info && info.link) || "",
        download_expires: linkExpiry(info && info.link, info && info.expires_in),
        appteka_url: (info && info.url) || `${APPTEKA}/profile/${USER_ID}`,
        source_url: meta.source_url || entry.source_url || "",
        versions: [],
    };

    if (override) {
        for (const key of OVERRIDE_KEYS) {
            if (!(key in override)) {
                continue;
            }
            if (key === "screenshots") {
                const shots = Array.isArray(override.screenshots) ? override.screenshots : [];
                app.screenshots = shots.filter((shot) => typeof shot === "string" && shot);
            } else {
                app[key] = override[key];
            }
        }
    }

    const list = versions
        .map((version) => ({
            version: version.ver_name || "",
            version_code: version.ver_code || 0,
            downloads: version.downloads || 0,
            app_id: version.app_id || "",
            url: version.app_id ? `${APPTEKA}/app/${version.app_id}` : "",
        }))
        .filter((version) => version.version);

    if (!list.some((version) => String(version.version) === String(app.version))) {
        list.unshift({
            version: app.version,
            version_code: app.version_code,
            downloads: app.downloads,
            app_id: app.app_id,
            url: app.app_id ? `${APPTEKA}/app/${app.app_id}` : app.appteka_url,
        });
    }

    list.sort((a, b) => Number(b.version_code || 0) - Number(a.version_code || 0));

    const usedSlugs = new Set();
    app.versions = list.slice(0, MAX_VERSIONS).map((version) => {
        let slug = versionSlug(version.version, version.version_code);
        if (usedSlugs.has(slug)) {
            slug = `${slug}-${version.version_code || 0}`;
        }
        usedSlugs.add(slug);
        return {
            ...version,
            slug,
            page: pagePath(app, { slug }),
        };
    });

    app.page = app.versions[0].page;

    for (const version of app.versions) {
        if (app.download_url && version.app_id && version.app_id === app.app_id) {
            version.download_url = app.download_url;
            version.download_expires = app.download_expires;
        }
    }

    return app;
}

async function mapWithConcurrency(items, limit, worker) {
    const results = new Array(items.length);
    let cursor = 0;

    async function run() {
        while (cursor < items.length) {
            const index = cursor;
            cursor += 1;
            results[index] = await worker(items[index], index);
        }
    }

    await Promise.all(new Array(Math.min(limit, items.length)).fill(0).map(run));
    return results;
}

async function readExisting() {
    try {
        return JSON.parse(await readFile(OUT_FILE, "utf8"));
    } catch (error) {
        return null;
    }
}

async function attachDownloads(apps) {
    const pending = apps.flatMap((app) => app.versions.filter((version) => version.app_id && !version.download_url));
    if (!pending.length) {
        return;
    }

    await mapWithConcurrency(pending, CONCURRENCY, async (version) => {
        try {
            const response = await fetchJson(
                endpointUrl(`${APPTEKA}/api/1/app/info?app_id=${encodeURIComponent(version.app_id)}&locale=id`),
            );
            const result = response && response.result;
            if (result && result.link) {
                version.download_url = result.link;
                version.download_expires = linkExpiry(result.link, result.expires_in);
            }
        } catch (error) {
            log(`link unduh ${version.app_id} gagal: ${error.message}`);
        }
    });
}

async function writePages(apps) {
    await rm(PAGE_DIR, { recursive: true, force: true });
    await rm("page", { recursive: true, force: true });

    const year = new Date().getFullYear();

    for (const app of apps) {
        for (const version of app.versions) {
            const dir = path.join(PAGE_DIR, "pkg", app.package, version.slug);
            await mkdir(dir, { recursive: true });
            await writeFile(path.join(dir, "index.html"), appPage(app, version, app.versions[0], year), "utf8");
        }
    }

    const total = apps.reduce((sum, app) => sum + app.versions.length, 0);
    log(`menulis ${total} halaman di ${PAGE_DIR}/pkg/`);
}

async function writeSitemaps(apps, generatedAt) {
    const namespace = "http://www.sitemaps.org/schemas/sitemap/0.9";
    const lastmod = new Date(generatedAt).toISOString();
    const sitemapFiles = new Set();
    const sitemapUrls = [];

    await mkdir(SITEMAP_DIR, { recursive: true });

    for (const app of apps) {
        const appId = String(app.app_id || "");
        if (!/^[A-Za-z0-9._-]+$/.test(appId)) {
            log(`lewati sitemap ${app.package}: app_id tidak valid`);
            continue;
        }

        const pages = Array.from(new Set((app.versions || []).map((version) => version.page).filter(Boolean)));
        if (!pages.length) {
            continue;
        }

        const filename = `app-${appId}.xml`;
        const entries = pages
            .map((page) => `    <url>\n        <loc>${esc(`${STORE_URL}/${String(page).replace(/^\/+/, "")}`)}</loc>\n        <lastmod>${lastmod}</lastmod>\n    </url>`)
            .join("\n");
        const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="${namespace}">\n${entries}\n</urlset>\n`;

        await writeFile(path.join(SITEMAP_DIR, filename), xml, "utf8");
        sitemapFiles.add(filename);
        sitemapUrls.push(`${STORE_URL}/${SITEMAP_DIR.split(path.sep).map(encodeURIComponent).join("/")}/${encodeURIComponent(filename)}`);
    }

    for (const filename of await readdir(SITEMAP_DIR)) {
        if (/^app-.+\.xml$/.test(filename) && !sitemapFiles.has(filename)) {
            await rm(path.join(SITEMAP_DIR, filename), { force: true });
        }
    }

    const sitemapEntries = sitemapUrls
        .map((url) => `    <sitemap>\n        <loc>${esc(url)}</loc>\n        <lastmod>${lastmod}</lastmod>\n    </sitemap>`)
        .join("\n");
    const indexXml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="${namespace}">\n${sitemapEntries}\n</sitemapindex>\n`;

    await mkdir(path.dirname(SITEMAP_INDEX_FILE), { recursive: true });
    await writeFile(SITEMAP_INDEX_FILE, indexXml, "utf8");
    log(`menulis ${SITEMAP_INDEX_FILE} dan ${sitemapFiles.size} sitemap anak di ${SITEMAP_DIR}/`);
}

async function main() {
    log(`mengambil daftar aplikasi user ${USER_ID} lewat ${WORKER_URL}`);

    let entries;
    try {
        const list = await fetchJson(
            endpointUrl(`${APPTEKA}/api/1/user/app/list?user_id=${USER_ID}&locale=id`),
        );
        const result = list && list.result;
        entries = Array.isArray(result && result.entries) ? result.entries : Array.isArray(result) ? result : [];
    } catch (error) {
        const existing = await readExisting();
        if (existing && Array.isArray(existing.apps)) {
            log(`gagal mengambil daftar (${error.message}); data lama dipertahankan`);
            process.exit(0);
        }
        log(`gagal mengambil daftar dan belum ada data lama: ${error.message}`);
        process.exit(1);
    }

    const unique = dedupeByPackage(entries).slice(0, MAX_APPS);
    log(`${entries.length} entri, ${unique.length} package unik`);

    const overrides = await loadOverrides();

    const built = await mapWithConcurrency(unique, CONCURRENCY, async (entry) => {
        let info = null;
        try {
            const response = await fetchJson(workerUrl(`/app-info?package=${encodeURIComponent(entry.package)}`));
            info = response && response.result ? response.result : null;
        } catch (error) {
            log(`detail ${entry.package} gagal: ${error.message}`);
        }

        return buildApp(entry, info, overrides.get(entry.package) || null);
    });

    built.sort((a, b) => Number(b.updated || 0) - Number(a.updated || 0));

    const visible = built.filter((app) => !app.hidden);
    await attachDownloads(visible);
    await writePages(visible);

    const payload = {
        generated_at: new Date().toISOString(),
        source: "appteka",
        worker: WORKER_URL,
        user_id: USER_ID,
        apps: visible,
    };

    const previous = await readExisting();
    if (previous && JSON.stringify(previous.apps) === JSON.stringify(payload.apps)) {
        log("daftar aplikasi tidak berubah");
    }

    await mkdir(path.dirname(OUT_FILE), { recursive: true });
    await writeFile(OUT_FILE, JSON.stringify(payload, null, 2) + "\n", "utf8");
    await writeSitemaps(visible, payload.generated_at);

    log(`menulis ${OUT_FILE}: ${visible.length} aplikasi`);
    for (const app of visible) {
        log(`  • ${app.label} (${app.package}) v${app.version} → ${app.page}`);
    }
}

main().catch((error) => {
    console.error("[build-apps] gagal:", error);
    process.exit(1);
});
