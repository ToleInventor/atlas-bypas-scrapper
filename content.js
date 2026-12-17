(() => {
  if (globalThis.__scrapperContentLoaded) return;
  globalThis.__scrapperContentLoaded = true;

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

  function getDescription(root) {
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

  function getPayCents(text) {
    const match = String(text || '').match(/Pays\s+\$(\d+(?:\.\d{1,2})?)\s+when submitted/i);
    return match ? Math.round(Number(match[1]) * 100) : null;
  }

  function extractWorkboard(root) {
    const media = getMedia(root);
    const pageText = cleanText(root.innerText || root.textContent);
    const sourceKey = getSourceKey(pageText);
    const segments = extractSegments(root);
    const batchCode = media.batchFromUrl || getBatchCode(pageText);
    const maxSegmentEnd = segments.reduce((maximum, segment) => Math.max(maximum, segment.end_ms || 0), 0);
    const videoIsPreview = /preview/i.test(media.objectKey);
    const episode = {
      batch_code: batchCode || null,
      pay_cents: getPayCents(pageText),
      source_key: sourceKey || media.mediaId || null,
      source_episode_id: media.mediaId || null,
      description: getDescription(root),
      preview_url: videoIsPreview ? (media.videoUrl || null) : null,
      original_url: !videoIsPreview && media.videoUrl ? media.videoUrl : null,
      video_object_key: media.objectKey || null,
      duration_ms: media.durationMs || maxSegmentEnd,
      segments,
      page_url: location.origin + location.pathname,
      captured_at: new Date().toISOString()
    };
    const warnings = [];
    if (!episode.batch_code) warnings.push('Batch code was not detected on this workboard.');
    if (!Number.isInteger(episode.pay_cents)) warnings.push('Episode pay was not detected on this workboard.');
    if (!episode.source_key) warnings.push('Episode task label was not detected.');
    if (!episode.source_episode_id) warnings.push('Unique media ID was not detected in the video URL.');
    if (!media.videoUrl) warnings.push('No video element URL was visible on this page.');
    if (!segments.length) warnings.push('No timed segment cards were detected.');
    return { page_type: 'workboard', batch_code: batchCode || null, batches: [], episodes: [episode], warnings };
  }

  function capturePage() {
    const root = document.querySelector('main[data-app-main]') || document.querySelector('main') || document.body;
    const hasVideo = Boolean(root.querySelector('video'));
    const hasSegments = Boolean(root.querySelector('textarea'));
    if (hasVideo && hasSegments) return extractWorkboard(root);

    return {
      page_type: 'not_workboard',
      batch_code: null,
      batches: [],
      episodes: [],
      warnings: ['Open an episode workboard with its video and timed segments.']
    };
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== 'scrapper:capture-current-page') return;
    try {
      sendResponse({ ok: true, capture: capturePage() });
    } catch (error) {
      sendResponse({ ok: false, error: error?.message || 'Page capture failed' });
    }
  });
})();
