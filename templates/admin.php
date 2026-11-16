<?php
/** Library admin — login shell + single-page dashboard. */
$admin  = $data['admin'] ?? null;
$csrf   = $admin['csrf'] ?? '';
$free   = nova_free_bytes();
$total  = (int) @disk_total_space(NOVA_ROOT);
$series = nova_db()->query(
    "SELECT s.id, s.slug, s.title_en, s.status,
            (SELECT COUNT(*) FROM videos v WHERE v.series_id = s.id) AS ep_count
       FROM series s ORDER BY s.sort_order DESC, s.id DESC"
)->fetchAll();
$bootAdmin = [
    'loggedIn' => (bool) $admin,
    'user'     => $admin['username'] ?? '',
    'csrf'     => $csrf,
    'storage'  => ['free' => $free, 'total' => $total],
];
?>
<div class="admin" id="admin">
  <div class="admin-login" id="login-view"<?= $admin ? ' hidden' : '' ?>>
    <form class="login-card" id="login-form" autocomplete="on">
      <div class="login-head">
        <span class="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M7 4 L20 12 L7 20 Z"/></svg>
        </span>
        <span class="brand-name"><?= h(nova_site_title()) ?></span>
      </div>
      <h1><?= h(t('admin.title')) ?></h1>

      <label class="field">
        <span><?= h(t('admin.user')) ?></span>
        <input type="text" name="username" autocomplete="username" required autofocus />
      </label>
      <label class="field">
        <span><?= h(t('admin.pass')) ?></span>
        <input type="password" name="password" autocomplete="current-password" required />
      </label>
      <p class="form-error is-hidden" id="login-err"></p>
      <button class="btn-primary wide" type="submit"><?= h(t('admin.signIn')) ?></button>
      <a class="login-back" href="<?= h(nova_url('/')) ?>">← <?= h(t('watch.back')) ?></a>
    </form>
  </div>

  <div class="admin-app" id="app-view"<?= $admin ? '' : ' hidden' ?>>
    <header class="admin-bar">
      <div class="wrap admin-bar-inner">
        <a class="brand" href="<?= h(nova_url('/')) ?>">
          <span class="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M7 4 L20 12 L7 20 Z"/></svg>
          </span>
          <span class="brand-name"><?= h(nova_site_title()) ?></span>
        </a>
        <nav class="admin-tabs" role="tablist">
          <button type="button" role="tab" data-tab="dash" class="is-active"><?= h(t('admin.tabDash')) ?></button>
          <button type="button" role="tab" data-tab="upload"><?= h(t('admin.tabUpload')) ?></button>
          <button type="button" role="tab" data-tab="videos"><?= h(t('admin.tabVideos')) ?></button>
          <button type="button" role="tab" data-tab="series"><?= h(t('admin.tabSeries')) ?></button>
        </nav>
        <div class="admin-bar-right">
          <span class="storage" id="storage-pill"></span>
          <button type="button" class="link-btn" id="settings-btn"><?= h(t('admin.settings')) ?></button>
          <button type="button" class="link-btn" id="pass-btn"><?= h(t('admin.changePass')) ?></button>
          <button type="button" class="btn-ghost sm" id="logout-btn"><?= h(t('admin.logout')) ?></button>
        </div>
      </div>
    </header>

    <div class="wrap admin-body">
      <p class="form-error is-hidden" id="global-err"></p>

      <!-- ---------------- Overview ---------------- -->
      <section class="admin-panel" data-panel="dash">
        <div class="panel-head">
          <h2 class="panel-title"><?= h(t('admin.tabDash')) ?></h2>
          <span class="rail-count" id="dash-sub"><?= h(t('admin.dashSub')) ?></span>
        </div>

        <div class="dash-kpis" id="dash-kpis"></div>

        <!-- Server status: CPU / memory / disk / network, 3s polling -->
        <div class="panel srv-panel">
          <div class="srv-head">
            <h3 class="panel-title"><?= h(t('admin.srvTitle')) ?></h3>
            <span class="srv-live"><span class="dot"></span> <span id="srv-updated">—</span></span>
          </div>
          <div class="gauges" id="srv-gauges"></div>
          <div class="srv-charts">
            <div class="srv-chart">
              <h4><?= h(t('admin.chartSys')) ?></h4>
              <svg id="chart-sys" viewBox="0 0 600 150" preserveAspectRatio="none" role="img"></svg>
              <div class="srv-legend">
                <span><i class="lg lg-accent"></i>CPU</span>
                <span><i class="lg lg-blue"></i><?= h(t('admin.srvMemShort')) ?></span>
              </div>
            </div>
            <div class="srv-chart">
              <h4><?= h(t('admin.chartNet')) ?></h4>
              <svg id="chart-net" viewBox="0 0 600 150" preserveAspectRatio="none" role="img"></svg>
              <div class="srv-legend">
                <span><i class="lg lg-green"></i>↓ <?= h(t('admin.srvDown')) ?></span>
                <span><i class="lg lg-orange"></i>↑ <?= h(t('admin.srvUp')) ?></span>
              </div>
            </div>
          </div>
          <p class="srv-meta" id="srv-meta"></p>
        </div>

        <!-- Server gauge detail popup (load / cpu / mem / disk) -->
        <div class="modal" id="srv-detail-modal" hidden>
          <div class="modal-card">
            <h2 id="srv-detail-title"></h2>
            <p class="srv-detail-badge" id="srv-detail-badge"></p>
            <div class="srv-detail-body" id="srv-detail-body"></div>
            <div class="modal-actions">
              <button type="button" class="btn-ghost" data-close-modal><?= h(t('admin.cancel')) ?></button>
            </div>
          </div>
        </div>

        <div class="dash-cols">
          <div class="panel">
            <h3 class="panel-title"><?= h(t('admin.chartUploads')) ?></h3>
            <svg id="chart-uploads" viewBox="0 0 600 170" preserveAspectRatio="none" role="img"></svg>
          </div>
          <div class="panel">
            <h3 class="panel-title"><?= h(t('admin.chartTop')) ?></h3>
            <div class="top-bars" id="chart-top"></div>
          </div>
        </div>

        <div class="dash-cols">
          <div class="panel">
            <h3 class="panel-title"><?= h(t('admin.recent')) ?></h3>
            <div class="dash-list" id="dash-recent"></div>
          </div>
          <div class="panel">
            <h3 class="panel-title"><?= h(t('admin.topViewed')) ?></h3>
            <div class="dash-list" id="dash-top"></div>
            <h3 class="panel-title" style="margin-top:18px"><?= h(t('admin.queue')) ?></h3>
            <div class="dash-list" id="dash-queue"></div>
          </div>
        </div>
      </section>

      <!-- ---------------- Upload ---------------- -->
      <section class="admin-panel" data-panel="upload" hidden>
        <h2 class="panel-title"><?= h(t('admin.uploadTitle')) ?></h2>
        <div class="upload-grid">
          <div class="upload-main">
            <div class="dropzone" id="dropzone" tabindex="0" role="button">
              <input type="file" id="file-input" accept="video/mp4,video/x-m4v,video/quicktime,video/x-matroska,video/webm,.mp4,.m4v,.mov,.mkv" hidden />
              <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5"/><path d="M4 16v2.5A1.5 1.5 0 0 0 5.5 20h13A1.5 1.5 0 0 0 20 18.5V16"/></svg>
              <b><?= h(t('admin.dropzone')) ?></b>
              <small><?= h(t('admin.dropHint')) ?></small>
            </div>
            <p class="picked" id="picked" hidden></p>

            <div class="upload-progress" id="upload-progress" hidden>
              <div class="bar"><span id="progress-fill"></span></div>
              <div class="progress-label"><span id="progress-text"></span><span id="progress-pct"></span></div>
            </div>

            <div class="form-grid">
              <label class="field span2">
                <span><?= h(t('admin.videoTitle')) ?></span>
                <input type="text" id="f-title" maxlength="160" />
              </label>
              <label class="field span2">
                <span><?= h(t('admin.videoDesc')) ?></span>
                <textarea id="f-overview" rows="3" maxlength="2000"></textarea>
              </label>
              <label class="field">
                <span><?= h(t('admin.seriesPick')) ?></span>
                <select id="f-series">
                  <option value="0"><?= h(t('admin.standalone')) ?></option>
                  <?php foreach ($series as $s): ?>
                  <option value="<?= (int) $s['id'] ?>"><?= h($s['title_en']) ?></option>
                  <?php endforeach; ?>
                </select>
              </label>
              <label class="field">
                <span><?= h(t('admin.episodeNo')) ?></span>
                <input type="number" id="f-episode" min="1" max="999" value="1" />
              </label>
              <label class="field">
                <span><?= h(t('admin.posterPick')) ?></span>
                <input type="file" id="f-poster" accept="image/*,.jpg,.jpeg,.png,.webp" />
              </label>
              <label class="field">
                <span><?= h(t('admin.subsPick')) ?></span>
                <input type="file" id="f-subs" accept=".vtt,.srt" multiple />
              </label>
            </div>

            <button class="btn-primary" type="button" id="upload-btn" disabled><?= h(t('admin.startUpload')) ?></button>
          </div>

          <aside class="upload-side">
            <div class="panel compact">
              <h3><?= h(t('admin.storage')) ?></h3>
              <p id="storage-detail"></p>
              <div class="storage-bar"><span id="storage-fill"></span></div>
              <small><?= h(t('admin.dropHint')) ?></small>
            </div>
          </aside>
        </div>
      </section>

      <!-- ---------------- Videos ---------------- -->
      <section class="admin-panel" data-panel="videos" hidden>
        <div class="panel-head">
          <h2 class="panel-title"><?= h(t('admin.tabVideos')) ?></h2>
          <span class="rail-count" id="video-count"></span>
        </div>

        <div class="toolbar">
          <label class="search">
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="7"/><path d="M16.5 16.5 21 21"/></svg>
            <input type="search" id="v-q" placeholder="<?= h(t('admin.searchPh')) ?>" autocomplete="off" />
          </label>
          <select id="v-status">
            <option value="all"><?= h(t('admin.filterAll')) ?></option>
            <option value="published"><?= h(t('admin.published')) ?></option>
            <option value="draft"><?= h(t('admin.draft')) ?></option>
            <option value="processing"><?= h(t('admin.processing')) ?></option>
            <option value="failed"><?= h(t('admin.failed')) ?></option>
          </select>
          <select id="v-sort">
            <option value="new"><?= h(t('admin.sortNew')) ?></option>
            <option value="old"><?= h(t('admin.sortOld')) ?></option>
            <option value="views"><?= h(t('admin.sortViews')) ?></option>
            <option value="title"><?= h(t('admin.sortTitle')) ?></option>
            <option value="size"><?= h(t('admin.sortSize')) ?></option>
            <option value="dur"><?= h(t('admin.sortDur')) ?></option>
          </select>
          <span class="spacer"></span>
          <button type="button" class="btn-ghost sm" data-goto="upload">+ <?= h(t('admin.uploadTitle')) ?></button>
        </div>

        <div class="bulk-bar" id="bulk-bar" hidden>
          <b id="bulk-count"></b>
          <button type="button" class="mini-btn" data-bulk="publish"><?= h(t('admin.bulkPublish')) ?></button>
          <button type="button" class="mini-btn" data-bulk="unpublish"><?= h(t('admin.bulkUnpublish')) ?></button>
          <button type="button" class="mini-btn danger" data-bulk="delete"><?= h(t('admin.bulkDelete')) ?></button>
          <button type="button" class="link-btn" id="bulk-clear"><?= h(t('admin.clearSel')) ?></button>
        </div>

        <div id="video-list" class="video-list"></div>
        <div class="pager" id="video-pager" hidden></div>
      </section>

      <!-- ---------------- Series ---------------- -->
      <section class="admin-panel" data-panel="series" hidden>
        <div class="panel-head">
          <h2 class="panel-title"><?= h(t('admin.tabSeries')) ?></h2>
          <button type="button" class="btn-primary sm" id="series-new">+ <?= h(t('admin.newSeries')) ?></button>
        </div>
        <div id="series-list" class="series-list"></div>
      </section>
    </div>
  </div>

  <!-- ---------------- Change password ---------------- -->
  <div class="modal" id="pass-modal" hidden>
    <form class="modal-card" id="pass-form">
      <h2><?= h(t('admin.changePass')) ?></h2>
      <label class="field"><span><?= h(t('admin.curPass')) ?></span><input type="password" id="pass-cur" required /></label>
      <label class="field"><span><?= h(t('admin.newPass')) ?></span><input type="password" id="pass-new" required minlength="8" /></label>
      <p class="form-error is-hidden" id="pass-err"></p>
      <div class="modal-actions">
        <button type="button" class="btn-ghost" data-close-modal><?= h(t('admin.cancel')) ?></button>
        <button type="submit" class="btn-primary"><?= h(t('admin.save')) ?></button>
      </div>
    </form>
  </div>

  <!-- ---------------- Edit video ---------------- -->
  <div class="modal" id="video-modal" hidden>
    <form class="modal-card wide" id="video-form">
      <h2 id="video-modal-title"><?= h(t('admin.editVideo')) ?></h2>
      <input type="hidden" id="e-id" />
      <label class="field"><span><?= h(t('admin.videoTitle')) ?></span><input type="text" id="e-title" maxlength="160" required /></label>
      <label class="field"><span><?= h(t('admin.videoDesc')) ?></span><textarea id="e-overview" rows="3" maxlength="2000"></textarea></label>
      <div class="form-grid">
        <label class="field">
          <span><?= h(t('admin.seriesPick')) ?></span>
          <select id="e-series"><option value="0"><?= h(t('admin.standalone')) ?></option></select>
        </label>
        <label class="field"><span><?= h(t('admin.episodeNo')) ?></span><input type="number" id="e-episode" min="0" max="999" /></label>
      </div>
      <div class="field">
        <span><?= h(t('admin.subsTitle')) ?></span>
        <div class="sub-list" id="e-subs"></div>
        <div class="inline-form" style="margin:8px 0 0">
          <input type="text" id="e-sub-lang" placeholder="<?= h(t('admin.subsLang')) ?>" maxlength="12" style="flex:0 1 170px" />
          <input type="file" id="e-sub-file" accept=".vtt,.srt" style="flex:1 1 160px" />
          <button type="button" class="mini-btn" id="e-sub-add"><?= h(t('admin.subsAdd')) ?></button>
        </div>
      </div>
      <label class="field">
        <span><?= h(t('admin.poster')) ?></span>
        <input type="file" id="e-poster" accept="image/*,.jpg,.jpeg,.png,.webp" />
      </label>
      <div class="field">
        <span><?= h(t('admin.tmdb')) ?></span>
        <p class="tmdb-status" id="e-tmdb-status"></p>
        <div class="inline-form tmdb-box">
          <input type="text" id="e-tmdb-q" placeholder="<?= h(t('admin.tmdbPh')) ?>" style="flex:1 1 180px" />
          <button type="button" class="mini-btn" id="e-tmdb-search"><?= h(t('admin.tmdbSearch')) ?></button>
        </div>
        <div class="tmdb-results" id="e-tmdb-results" hidden></div>
      </div>
      <p class="form-error is-hidden" id="video-err"></p>
      <div class="modal-actions">
        <button type="button" class="btn-ghost" data-close-modal><?= h(t('admin.cancel')) ?></button>
        <button type="submit" class="btn-primary"><?= h(t('admin.save')) ?></button>
      </div>
    </form>
  </div>

  <!-- ---------------- Settings ---------------- -->
  <div class="modal" id="settings-modal" hidden>
    <form class="modal-card" id="settings-form">
      <h2><?= h(t('admin.settings')) ?></h2>
      <label class="field">
        <span><?= h(t('admin.siteTitle')) ?></span>
        <input type="text" id="set-site-title" maxlength="60" placeholder="NOVA STREAM" />
      </label>
      <label class="field">
        <span><?= h(t('admin.siteTagline')) ?></span>
        <input type="text" id="set-site-tagline" maxlength="120" />
      </label>
      <div class="form-grid">
        <label class="field">
          <span><?= h(t('admin.siteAccent')) ?></span>
          <input type="color" id="set-site-accent" value="#ff4757" style="height:42px;padding:4px" />
        </label>
        <label class="field">
          <span><?= h(t('admin.siteIcon')) ?></span>
          <input type="file" id="set-site-icon" accept="image/png,image/svg+xml,image/jpeg,image/webp,image/x-icon" />
        </label>
      </div>
      <p class="tmdb-status" id="set-icon-status"></p>
      <div class="field">
        <span><?= h(t('admin.scraperSource')) ?></span>
        <select id="set-scraper-source">
          <option value="tmdb"><?= h(t('admin.scraperTmdb')) ?></option>
          <option value="tvmaze"><?= h(t('admin.scraperTvmaze')) ?></option>
          <option value="omdb"><?= h(t('admin.scraperOmdb')) ?></option>
          <option value="ai"><?= h(t('admin.scraperAi')) ?></option>
        </select>
        <p class="tmdb-status"><?= h(t('admin.scraperHint')) ?></p>
      </div>
      <label class="field">
        <span><?= h(t('admin.omdbKey')) ?></span>
        <input type="text" id="set-omdb-key" maxlength="80" placeholder="OMDb API key" autocomplete="off" />
      </label>
      <div class="field">
        <label class="check-row">
          <input type="checkbox" id="set-ai-enabled" />
          <span><?= h(t('admin.aiEnabled')) ?></span>
        </label>
      </div>
      <label class="field">
        <span><?= h(t('admin.aiKey')) ?></span>
        <input type="password" id="set-ai-key" maxlength="200" placeholder="sk-…" autocomplete="off" />
      </label>
      <div class="form-grid">
        <label class="field">
          <span><?= h(t('admin.aiBase')) ?></span>
          <input type="text" id="set-ai-base" maxlength="200" placeholder="https://api.deepseek.com" />
        </label>
        <label class="field">
          <span><?= h(t('admin.aiModel')) ?></span>
          <div class="model-row">
            <select id="set-ai-model">
              <option value="deepseek-flash">deepseek-flash — V4.1-Flash（默认）</option>
              <option value="deepseek-v4-pro">deepseek-v4-pro — V4-Pro</option>
              <option value="__custom"><?= h(t('admin.aiModelCustom')) ?></option>
            </select>
            <button type="button" class="mini-btn" id="set-ai-models-btn"><?= h(t('admin.aiFetchModels')) ?></button>
          </div>
        </label>
        <label class="field" id="set-ai-model-custom-field" hidden>
          <span><?= h(t('admin.aiModelCustomName')) ?></span>
          <input type="text" id="set-ai-model-custom" maxlength="60" placeholder="gpt-4o-mini / qwen-plus …" autocomplete="off" />
        </label>
      </div>
      <div class="inline-form">
        <button type="button" class="mini-btn" id="set-ai-test"><?= h(t('admin.aiTest')) ?></button>
        <p class="tmdb-status" id="set-ai-status" style="flex:1"></p>
      </div>
      <label class="field">
        <span><?= h(t('admin.tmdbToken')) ?></span>
        <input type="text" id="set-tmdb-token" maxlength="400" placeholder="eyJhbGciOi…" autocomplete="off" />
      </label>
      <p class="tmdb-status" id="set-tmdb-status"></p>
      <p class="form-error is-hidden" id="settings-err"></p>
      <div class="modal-actions">
        <button type="button" class="btn-ghost" data-close-modal><?= h(t('admin.cancel')) ?></button>
        <button type="submit" class="btn-primary"><?= h(t('admin.save')) ?></button>
      </div>
    </form>
  </div>

  <!-- ---------------- Edit series ---------------- -->
  <div class="modal" id="series-modal" hidden>
    <form class="modal-card wide" id="series-form">
      <h2 id="series-modal-title"><?= h(t('admin.newSeries')) ?></h2>
      <input type="hidden" id="s-id" />
      <label class="field"><span><?= h(t('admin.seriesName')) ?></span><input type="text" id="s-title" maxlength="160" required /></label>
      <label class="field"><span><?= h(t('admin.overview')) ?></span><textarea id="s-overview" rows="3" maxlength="2000"></textarea></label>
      <div class="form-grid">
        <label class="field"><span><?= h(t('admin.year')) ?></span><input type="number" id="s-year" min="1900" max="2100" /></label>
        <label class="field"><span><?= h(t('admin.rating')) ?></span><input type="text" id="s-rating" maxlength="8" placeholder="8.5" /></label>
        <label class="field span2"><span><?= h(t('admin.genres')) ?></span><input type="text" id="s-genres" maxlength="120" placeholder="Drama, Action" /></label>
      </div>
      <div class="form-grid" id="s-art-fields" hidden>
        <label class="field"><span><?= h(t('admin.poster')) ?></span><input type="file" id="s-poster" accept="image/*,.jpg,.jpeg,.png,.webp" /></label>
        <label class="field"><span><?= h(t('admin.backdrop')) ?></span><input type="file" id="s-backdrop" accept="image/*,.jpg,.jpeg,.png,.webp" /></label>
      </div>
      <div class="field" id="s-tmdb-fields" hidden>
        <span><?= h(t('admin.tmdb')) ?></span>
        <p class="tmdb-status" id="s-tmdb-status"></p>
        <div class="inline-form tmdb-box">
          <input type="text" id="s-tmdb-q" placeholder="<?= h(t('admin.tmdbPh')) ?>" style="flex:1 1 180px" />
          <button type="button" class="mini-btn" id="s-tmdb-search"><?= h(t('admin.tmdbSearch')) ?></button>
        </div>
        <div class="tmdb-results" id="s-tmdb-results" hidden></div>
      </div>
      <p class="form-error is-hidden" id="series-err"></p>
      <div class="modal-actions">
        <button type="button" class="btn-ghost" data-close-modal><?= h(t('admin.cancel')) ?></button>
        <button type="submit" class="btn-primary"><?= h(t('admin.save')) ?></button>
      </div>
    </form>
  </div>
</div>

<script>window.NOVA = Object.assign(window.NOVA || {}, {admin: <?= json_encode($bootAdmin, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?>});</script>
