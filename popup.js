const QUEUE_KEY = 'scrapperCaptureQueue';
const BATCH_HINT_KEY = 'scrapperBatchHint';
const $ = (id) => document.getElementById(id);
let queue = { batches: {}, pages: [], realImported: [], videoSaved: [] };

function normalize(value) {
  return String(value || '').trim().toLowerCase();
}

function setStatus(message, type = '') {
  const node = $('status');
  node.textContent = message;
  node.className = `status ${type}`.trim();
}

function episodeCounts(batch) {
  const episodes = Object.values(batch.episodes || {});
  return {
    episodes: episodes.length,
    segments: episodes.reduce((sum, episode) => sum + (episode.segments?.length || 0), 0)
  };
}

function renderQueue() {
  const batches = Object.values(queue.batches || {});
  const title = $('queue-title');
  const list = $('queue-list');
  if (!batches.length) {
    title.textContent = 'Capture queue';
    list.textContent = 'No captured pages yet.';
    return;
  }
  const episodeCount = batches.reduce((sum, batch) => sum + episodeCounts(batch).episodes, 0);
  const segmentCount = batches.reduce((sum, batch) => sum + episodeCounts(batch).segments, 0);
  title.textContent = `${batches.length} batches · ${episodeCount} episodes · ${segmentCount} segments`;
  list.innerHTML = batches.map((batch) => {
    const counts = episodeCounts(batch);
    const lastPage = batch.last_page_type || 'captured';
    return `<div class="batch"><strong>${escapeHtml(batch.batch_code)}</strong><small>${counts.episodes} episodes · ${counts.segments} segments · latest: ${escapeHtml(lastPage)}</small></div>`;
  }).join('');
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
}

async function saveQueue() {
  await chrome.storage.local.set({ [QUEUE_KEY]: queue });
  renderQueue();
}

function mergeCapture(capture, batchHint) {
  const pageRecord = {
    page_type: capture.page_type || 'unknown',
    page_url: capture.page_url || '',
    captured_at: capture.captured_at || new Date().toISOString(),
    warnings: capture.warnings || []
  };
  queue.pages = [pageRecord, ...(queue.pages || [])].slice(0, 100);

  for (const capturedBatch of capture.batches || []) {
    const code = String(capturedBatch.batch_code || '').trim();
    if (!code) continue;
    const key = normalize(code);
    const capturedEpisodes = Array.isArray(capturedBatch.episodes) ? capturedBatch.episodes : [];
    const metadata = { ...capturedBatch };
    delete metadata.episodes;
    const existing = queue.batches[key] || { batch_code: code, source_name: capturedBatch.source_name || code, status: 'active', episodes: {} };
    Object.assign(existing, metadata);
    existing.episodes = existing.episodes && !Array.isArray(existing.episodes) ? existing.episodes : {};
    for (const episode of capturedEpisodes) {
      const sourceKey = String(episode?.source_key || '').trim();
      if (sourceKey) existing.episodes[sourceKey] = { ...(existing.episodes[sourceKey] || {}), ...episode, batch_code: code };
    }
    existing.last_page_type = capture.page_type;
    queue.batches[key] = existing;
  }

  for (const capturedEpisode of capture.episodes || []) {
    const code = String(capturedEpisode.batch_code || batchHint || (capture.batches?.length === 1 ? capture.batches[0].batch_code : '')).trim();
    if (!code) continue;
    const key = normalize(code);
    const batch = queue.batches[key] || { batch_code: code, source_name: code, status: 'active', pay_cents: capturedEpisode.pay_cents, episodes: {} };
    batch.episodes = batch.episodes && !Array.isArray(batch.episodes) ? batch.episodes : {};
    const sourceKey = String(capturedEpisode.source_key || capturedEpisode.source_episode_id || '').trim();
    if (!sourceKey) continue;
    const oldEpisode = batch.episodes[sourceKey] || {};
    batch.episodes[sourceKey] = { ...oldEpisode, ...capturedEpisode, batch_code: code };
    queue.videoSaved = (queue.videoSaved || []).filter((item) => item !== `${key}::${sourceKey}`);
    batch.last_page_type = capture.page_type;
    queue.batches[key] = batch;
  }
  return pageRecord;
}

async function captureCurrentPage() {
  $('capture').disabled = true;
  setStatus('Reading the current Atlas Capture page…');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url?.startsWith('https://audit.atlascapture.io/')) {
      throw new Error('Open the original Atlas Capture page you want to inspect, then try again.');
    }
    const batchHint = $('batch-hint').value.trim();
    const reply = await chrome.tabs.sendMessage(tab.id, { type: 'scrapper:capture-current-page', batchHint });
    if (!reply?.ok) throw new Error(reply?.error || 'The page capture failed. Reload the source page and try again.');
    const capture = reply.capture || {};
    if (!capture.batches?.length && !capture.episodes?.length) {
      throw new Error((capture.warnings || []).join(' ') || 'No batch or episode data was detected on this page.');
    }
    mergeCapture(capture, batchHint);
    await saveQueue();
    const episodeCount = capture.episodes?.length || 0;
    const segmentCount = (capture.episodes || []).reduce((sum, episode) => sum + (episode.segments?.length || 0), 0);
    const warnings = capture.warnings?.length ? ` ${capture.warnings.join(' ')}` : '';
    setStatus(`Captured ${capture.page_type}: ${capture.batches?.length || 0} batch rows, ${episodeCount} episodes, ${segmentCount} segments.${warnings}`, capture.warnings?.length ? '' : 'success');
  } catch (error) {
    setStatus(error.message || String(error), 'error');
  } finally {
    $('capture').disabled = false;
  }
}

async function uploadNewBatches() {
  $('upload').disabled = true;
  setStatus('Checking new batches, then importing metadata and starting video downloads…');
  try {
    const adminSecret = $('admin-secret').value.trim();
    if (!adminSecret) throw new Error('Enter the backend admin secret to import into the real database.');
    const knownResult = await chrome.runtime.sendMessage({ type: 'scrapper:get-known-batches', adminSecret });
    if (!knownResult?.ok) throw new Error(knownResult?.error || 'Could not read known backend batches. Is the backend running?');
    const known = new Set((knownResult.knownBatchCodes || []).map(normalize));
    const imported = new Set((queue.realImported || []).map(normalize));
    const newBatches = Object.values(queue.batches || {}).filter((batch) => {
      const code = normalize(batch.batch_code);
      return code && (!known.has(code) || imported.has(code));
    });
    const batchesToImport = newBatches.map((batch) => ({
      batch,
      episodes: Object.values(batch.episodes || {}).filter((episode) =>
        String(episode.source_key || '').trim() && Array.isArray(episode.segments) && episode.segments.length > 0
      )
    })).filter(({ batch, episodes }) => episodes.length && !imported.has(normalize(batch.batch_code)));

    let importPromise = Promise.resolve({ importedCount: 0 });
    if (batchesToImport.length) {
      importPromise = (async () => {
        let importedCount = 0;
        for (const { batch, episodes } of batchesToImport) {
          const reply = await chrome.runtime.sendMessage({
            type: 'scrapper:real-import',
            adminSecret,
            payload: {
              batch: {
                batch_code: batch.batch_code,
                source_name: batch.source_name || batch.batch_code,
                status: batch.status || 'active',
                pay_cents: Number.isInteger(batch.pay_cents) ? batch.pay_cents : 295
              },
              episodes: episodes.map((episode) => ({
                source_key: episode.source_key,
                description: episode.description || '',
                preview_url: episode.preview_url || null,
                original_url: episode.original_url || null,
                duration_ms: episode.duration_ms || 0,
                segments: episode.segments
              }))
            }
          });
          if (!reply?.ok) throw new Error(reply?.error || `Import failed for batch ${batch.batch_code}`);
          importedCount++;
          queue.realImported = [...new Set([...(queue.realImported || []), batch.batch_code])];
          await saveQueue();
        }
        return { importedCount };
      })();
    }

    const [importOutcome, videoOutcome] = await Promise.allSettled([
      importPromise,
      downloadVideosForBatches(newBatches)
    ]);
    const importMessage = importOutcome.status === 'fulfilled'
      ? `Imported ${importOutcome.value.importedCount} batch(es)`
      : `Import failed: ${importOutcome.reason?.message || importOutcome.reason}`;
    if (videoOutcome.status === 'rejected') throw new Error(`${importMessage}. Video download failed: ${videoOutcome.reason?.message || videoOutcome.reason}`);
    const savedVideos = videoOutcome.value;
    if (importOutcome.status === 'rejected') throw new Error(`${importMessage}. Saved ${savedVideos} video file(s).`);
    if (importOutcome.value.importedCount === 0 && savedVideos === 0) {
      setStatus('No new importable batches or uncopied videos. Capture complete workboard pages first.', 'success');
      return;
    }
    setStatus(`${importMessage}; saved ${savedVideos} video file(s) under backend/temp_uploads/videos.`, 'success');
  } catch (error) {
    setStatus(error.message || String(error), 'error');
  } finally {
    $('upload').disabled = false;
  }
}

async function downloadVideosForBatches(batches) {
  const saved = new Set(queue.videoSaved || []);
  const items = batches.flatMap((batch) =>
    Object.values(batch.episodes || {}).map((episode) => ({ batch, episode }))
  ).filter(({ batch, episode }) => {
    const sourceKey = String(episode.source_key || episode.source_episode_id || '').trim();
    return sourceKey && (episode.original_url || episode.preview_url) && !saved.has(`${normalize(batch.batch_code)}::${sourceKey}`);
  });
  for (let index = 0; index < items.length; index++) {
    const { batch, episode } = items[index];
    const sourceKey = String(episode.source_key || episode.source_episode_id).trim();
    setStatus(`Saving video ${index + 1} of ${items.length} to the backend…`);
    const reply = await chrome.runtime.sendMessage({
      type: 'scrapper:save-video',
      adminSecret: $('admin-secret').value.trim(),
      payload: {
        video_url: episode.original_url || episode.preview_url,
        batch_code: batch.batch_code,
        source_key: sourceKey,
        source_episode_id: episode.source_episode_id || null,
        video_object_key: episode.video_object_key || null
      }
    });
    if (!reply?.ok) throw new Error(reply?.error || `Could not save ${sourceKey}`);
    saved.add(`${normalize(batch.batch_code)}::${sourceKey}`);
    queue.videoSaved = [...saved];
    await saveQueue();
  }
  return items.length;
}

async function saveVideosToBackend() {
  const button = $('save-videos');
  button.disabled = true;
  try {
    const count = await downloadVideosForBatches(Object.values(queue.batches || {}));
    setStatus(count ? `Saved ${count} video file(s) under backend/temp_uploads/videos.` : 'No uncopied video URLs in the capture queue. Capture a workboard first.', 'success');
  } catch (error) {
    setStatus(error.message || String(error), 'error');
  } finally {
    button.disabled = false;
  }
}

async function clearQueue() {
  queue = { batches: {}, pages: [], realImported: [], videoSaved: [] };
  await saveQueue();
  setStatus('Capture queue cleared. Nothing was deleted from the source site or database.');
}

$('capture').addEventListener('click', captureCurrentPage);
$('upload').addEventListener('click', uploadNewBatches);
$('save-videos').addEventListener('click', saveVideosToBackend);
$('clear').addEventListener('click', clearQueue);
$('batch-hint').addEventListener('change', () => chrome.storage.local.set({ [BATCH_HINT_KEY]: $('batch-hint').value.trim() }));

chrome.storage.local.get([QUEUE_KEY, BATCH_HINT_KEY]).then((stored) => {
  queue = stored[QUEUE_KEY] || { batches: {}, pages: [] };
  queue.batches ||= {};
  queue.pages ||= [];
  queue.realImported ||= [];
  queue.videoSaved ||= [];
  $('batch-hint').value = stored[BATCH_HINT_KEY] || '';
  renderQueue();
});
