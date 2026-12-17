(() => {
  const SOURCE_KEY_RE = /\b\d{8}_[A-Za-z0-9_]+\b/;
  const BATCH_PATTERNS = [
    /\bMC\d{3,}\b/i,
    /\bStudio\d+(?:-[A-Za-z0-9]+)+\b/i
  ];

  function cleanText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function getBatchCode(value) {
    const text = String(value || '');
    for (const pattern of BATCH_PATTERNS) {
      const match = text.match(pattern);
      if (match) return match[0];
    }
    return '';
  }

  function getSourceKey(value) {
    return String(value || '').match(SOURCE_KEY_RE)?.[0] || '';
  }

  function parseTimecode(value) {
    const match = String(value || '').trim().match(/^(\d+):(\d{2})(?:\.(\d+))?$/);
    if (!match) return null;
    const minutes = Number(match[1]);
    const seconds = Number(match[2]);
    const fraction = match[3] ? Number(`0.${match[3]}`) : 0;
    return Math.round((minutes * 60 + seconds + fraction) * 1000);
  }

  function parseSegmentRange(value) {
    const text = cleanText(value);
    const match = text.match(/^(\d+)\s*[·.]\s*(\d+:\d{2}(?:\.\d+)?)\s*[–—-]\s*(\d+:\d{2}(?:\.\d+)?)/);
    if (!match) return null;
    const start = parseTimecode(match[2]);
    const end = parseTimecode(match[3]);
    if (start === null || end === null || end <= start) return null;
    return { ordinal: Number(match[1]), start_ms: start, end_ms: end };
  }

  function findOriginalLabel(article) {
    const paragraphs = Array.from(article.querySelectorAll('p'));
    const original = paragraphs.find((paragraph) => /^\s*Original\s*:/i.test(paragraph.textContent || ''));
    if (!original) return '';
    return cleanText(original.textContent).replace(/^Original\s*:\s*/i, '');
  }

  function extractSegments(root) {
    const textareas = Array.from(root.querySelectorAll('textarea'));
    const result = [];
    for (const textarea of textareas) {
      const label = textarea.getAttribute('aria-label') || '';
      const labelOrdinal = label.match(/segment\s+(\d+)/i);
      const article = textarea.closest('article') || textarea.parentElement?.parentElement;
      if (!article) continue;
      const headerButton = article.querySelector('button');
      const range = parseSegmentRange(headerButton?.innerText || headerButton?.textContent || '');
      const ordinal = range?.ordinal || Number(labelOrdinal?.[1]) || result.length + 1;
      const originalLabel = findOriginalLabel(article);
      const statusText = Array.from(article.querySelectorAll('span'))
        .map((span) => cleanText(span.textContent))
        .find((text) => /^(unreviewed|reviewed|accepted)$/i.test(text)) || '';
      const reviewStatus = statusText.toLowerCase() || 'unknown';
      const fromWorkboard = {
        ordinal,
        start_ms: range?.start_ms ?? null,
        end_ms: range?.end_ms ?? null,
        original_label: originalLabel,
        label_text: String(textarea.value ?? textarea.textContent ?? ''),
        review_status: reviewStatus
      };
      if (fromWorkboard.start_ms !== null && fromWorkboard.end_ms !== null) result.push(fromWorkboard);
    }
    return result;
  }

  function getDescription(root, sourceKey) {
    const candidates = Array.from(root.querySelectorAll('p'))
      .map((element) => cleanText(element.textContent))
      .filter((text) => text.length >= 80 && !/^Original\s*:/i.test(text) && !SOURCE_KEY_RE.test(text));
    return candidates.sort((a, b) => b.length - a.length)[0] || '';
  }

  function getMedia(root) {
    const video = root.querySelector('video');
    if (!video) return { videoUrl: '', objectKey: '', durationMs: 0, batchFromUrl: '', mediaId: '' };
    const videoUrl = video.currentSrc || video.src || video.querySelector('source')?.src || '';
    let path = '';
    try { path = new URL(videoUrl, location.href).pathname; } catch { /* malformed URL */ }
    const parts = path.split('/').filter(Boolean);
    const batchFromUrl = getBatchCode(path);
    const batchIndex = parts.findIndex((part) => part.toLowerCase() === batchFromUrl.toLowerCase());
    const mediaId = batchIndex >= 0 ? (parts[batchIndex + 1] || '') : '';
    return {
      videoUrl,
      objectKey: path.replace(/^\/+/, ''),
      durationMs: Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : 0,
      batchFromUrl,
      mediaId
    };
  }

  function readPayCents(text) {
    const match = String(text || '').match(/\$(\d+(?:\.\d{1,2})?)/);
    return match ? Math.round(Number(match[1]) * 100) : null;
  }

  function extractWorkboard(root, batchHint) {
    const media = getMedia(root);
    const pageText = cleanText(root.innerText || root.textContent);
    const sourceKey = getSourceKey(pageText);
    const segments = extractSegments(root);
    const batchCode = media.batchFromUrl || getBatchCode(pageText) || batchHint;
    const maxSegmentEnd = segments.reduce((maximum, segment) => Math.max(maximum, segment.end_ms || 0), 0);
    const videoIsPreview = /preview/i.test(media.objectKey);
    const episode = {
      batch_code: batchCode || null,
      source_key: sourceKey || media.mediaId || null,
      source_episode_id: media.mediaId || null,
      description: getDescription(root, sourceKey),
      preview_url: videoIsPreview ? (media.videoUrl || null) : null,
      original_url: !videoIsPreview && media.videoUrl ? media.videoUrl : null,
      video_object_key: media.objectKey || null,
      duration_ms: media.durationMs || maxSegmentEnd,
      segments,
      page_url: location.origin + location.pathname,
      captured_at: new Date().toISOString()
    };
    const warnings = [];
    if (!episode.batch_code) warnings.push('Batch code was not detected. Set the batch code in the popup and capture again.');
    if (!episode.source_key) warnings.push('Episode source key was not detected.');
    if (!media.videoUrl) warnings.push('No video element URL was visible on this page.');
    if (!segments.length) warnings.push('No timed segment cards were detected.');
    return { page_type: 'workboard', batch_code: batchCode || null, batches: [], episodes: [episode], warnings };
  }

  function extractEpisodeRows(root, batchHint) {
    const panel = root.querySelector('[role="tabpanel"]') || root;
    const episodes = [];
    for (const button of panel.querySelectorAll('button')) {
      const text = cleanText(button.innerText || button.textContent);
      const sourceKey = getSourceKey(text);
      if (!sourceKey) continue;
      const batchCode = getBatchCode(text) || batchHint || null;
      const keyIndex = text.indexOf(sourceKey);
      const beforeKey = keyIndex > 0 ? text.slice(0, keyIndex).replace(/[·|]+\s*$/, '').trim() : '';
      const counts = text.match(/(\d+)\s*\/\s*(\d+)\s*reviewed/i);
      episodes.push({
        batch_code: batchCode,
        source_key: sourceKey,
        description: beforeKey,
        segment_count: counts ? Number(counts[2]) : null,
        reviewed_count: counts ? Number(counts[1]) : null,
        pay_cents: readPayCents(text),
        page_url: location.origin + location.pathname,
        captured_at: new Date().toISOString()
      });
    }
    const batchCodes = [...new Set(episodes.map((episode) => episode.batch_code).filter(Boolean))];
    return {
      page_type: 'episodes',
      batch_code: batchCodes.length === 1 ? batchCodes[0] : (batchHint || null),
      batches: [],
      episodes,
      warnings: episodes.some((episode) => !episode.batch_code) ? ['Some episode rows have no detected batch code.'] : []
    };
  }

  function extractBatchRows(root) {
    const panel = root.querySelector('[role="tabpanel"]') || root;
    const batches = [];
    for (const button of panel.querySelectorAll('button,a')) {
      const text = cleanText(button.innerText || button.textContent);
      const batchCode = getBatchCode(text);
      if (!batchCode || /^(active batches|my episodes)$/i.test(text)) continue;
      if (batches.some((batch) => batch.batch_code.toLowerCase() === batchCode.toLowerCase())) continue;
      const sourceKey = getSourceKey(text);
      const count = text.match(/(\d+)\s*(?:episodes?|available)/i);
      batches.push({
        batch_code: batchCode,
        source_name: batchCode,
        status: 'active',
        available_count_on_source: count ? Number(count[1]) : null,
        pay_cents: readPayCents(text),
        episodes: sourceKey ? [{ source_key: sourceKey }] : []
      });
    }
    return {
      page_type: 'switchboard',
      batch_code: null,
      batches,
      episodes: [],
      warnings: batches.length ? [] : ['No batch rows detected. Open the Active Batches tab on the source site and capture again.']
    };
  }

  function capturePage(batchHint = '') {
    const root = document.querySelector('main[data-app-main]') || document.querySelector('main') || document.body;
    const hasVideo = Boolean(root.querySelector('video'));
    const hasSegments = Boolean(root.querySelector('textarea'));
    if (hasVideo && hasSegments) return extractWorkboard(root, batchHint);

    const pageText = cleanText(root.innerText || root.textContent);
    const selectedTab = Array.from(root.querySelectorAll('[role="tab"]'))
      .find((tab) => tab.getAttribute('aria-selected') === 'true' || tab.getAttribute('data-state') === 'active');
    const selectedTabText = cleanText(selectedTab?.innerText || selectedTab?.textContent).toLowerCase();
    if (selectedTabText.includes('my episodes')) return extractEpisodeRows(root, batchHint);
    if (selectedTabText.includes('active batches')) return extractBatchRows(root);
    if (/your episodes/i.test(pageText) && SOURCE_KEY_RE.test(pageText)) return extractEpisodeRows(root, batchHint);
    if (/active batches/i.test(pageText)) return extractBatchRows(root);

    return {
      page_type: 'unknown',
      batch_code: batchHint || null,
      batches: [],
      episodes: [],
      warnings: ['This page does not look like the FLR switchboard, My Episodes, or a workboard.']
    };
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== 'scrapper:capture-current-page') return;
    try {
      sendResponse({ ok: true, capture: capturePage(message.batchHint || '') });
    } catch (error) {
      sendResponse({ ok: false, error: error?.message || 'Page capture failed' });
    }
  });
})();
