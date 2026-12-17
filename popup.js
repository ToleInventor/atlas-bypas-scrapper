const $ = (id) => document.getElementById(id);

function setStatus(message, type = '') {
  const node = $('status');
  node.textContent = message;
  node.className = `status ${type}`.trim();
}

function isMissingMessageReceiver(error) {
  return /receiving end does not exist|could not establish connection/i.test(error?.message || String(error));
}

async function sendPageCapture(tabId) {
  const message = { type: 'scrapper:capture-current-page' };
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (error) {
    if (!isMissingMessageReceiver(error)) throw error;
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    return chrome.tabs.sendMessage(tabId, message);
  }
}

async function captureAndSubmitWorkboard() {
  const button = $('capture-submit');
  button.disabled = true;
  setStatus('Reading the current workboard…');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url?.startsWith('https://audit.atlascapture.io/')) {
      throw new Error('Open the Atlas Capture workboard first.');
    }
    const reply = await sendPageCapture(tab.id);
    if (!reply?.ok) throw new Error(reply?.error || 'Could not read the workboard.');
    const capture = reply.capture || {};
    if (capture.page_type !== 'workboard') {
      throw new Error('Open the episode workboard with its video and timed segments.');
    }
    const episode = capture.episodes?.[0];
    const batchCode = String(episode?.batch_code || '').trim();
    const taskKey = String(episode?.source_key || '').trim();
    const mediaId = String(episode?.source_episode_id || '').trim();
    if (!batchCode || !taskKey || !mediaId || !episode?.segments?.length) {
      throw new Error('The workboard is missing its batch, task label, media ID, or segment details.');
    }
    if (!(episode.original_url || episode.preview_url)) {
      throw new Error('The workboard video has not loaded yet. Wait for it, then capture again.');
    }

    const episodeKey = `${taskKey}__${mediaId}`;
    const batch = {
      batch_code: batchCode,
      source_name: batchCode,
      status: 'active',
      pay_cents: Number.isInteger(episode.pay_cents) ? episode.pay_cents : 295
    };
    setStatus(`Uploading episode ${mediaId} and saving its video…`);
    const [importResult, videoResult] = await Promise.allSettled([
      chrome.runtime.sendMessage({
        type: 'scrapper:real-import',
        payload: {
          batch,
          episodes: [{
            source_key: episodeKey,
            source_task_key: taskKey,
            source_episode_id: mediaId,
            description: episode.description || '',
            preview_url: episode.preview_url || null,
            original_url: episode.original_url || null,
            duration_ms: episode.duration_ms || 0,
            segments: episode.segments
          }]
        }
      }),
      chrome.runtime.sendMessage({
        type: 'scrapper:save-video',
        payload: {
          video_url: episode.original_url || episode.preview_url,
          batch_code: batchCode,
          source_key: taskKey,
          source_task_key: taskKey,
          episode_key: episodeKey,
          source_episode_id: mediaId,
          video_object_key: episode.video_object_key || null,
          description: episode.description || '',
          pay_cents: batch.pay_cents,
          duration_ms: episode.duration_ms || 0,
          segment_count: episode.segments.length,
          segments: episode.segments,
          page_url: episode.page_url || '',
          captured_at: episode.captured_at || ''
        }
      })
    ]);
    if (importResult.status === 'rejected') throw new Error(`Episode upload failed: ${importResult.reason?.message || importResult.reason}`);
    if (!importResult.value?.ok) throw new Error(importResult.value?.error || `Episode upload failed for ${mediaId}`);
    if (videoResult.status === 'rejected') throw new Error(`Video save failed: ${videoResult.reason?.message || videoResult.reason}`);
    if (!videoResult.value?.ok) throw new Error(videoResult.value?.error || `Video save failed for ${mediaId}`);

    const backendResult = importResult.value.result || {};
    const video = videoResult.value.result || {};
    const taskMessage = backendResult.episodes_skipped_with_history
      ? `Episode ${mediaId} already has saved work; the backend kept it intact.`
      : `Uploaded episode ${mediaId} (${taskKey}).`;
    const videoMessage = video.already_exists
      ? `Video file ${video.filename} already exists.`
      : `Saved video as ${video.filename}.`;
    setStatus(`${taskMessage} ${videoMessage}`, 'success');
  } catch (error) {
    setStatus(isMissingMessageReceiver(error)
      ? 'Scrapper could not reach its page or background listener. Reload Scrapper and the Atlas tab, then retry.'
      : (error.message || String(error)), 'error');
  } finally {
    button.disabled = false;
  }
}

$('capture-submit').addEventListener('click', captureAndSubmitWorkboard);
