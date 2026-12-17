# Scrapper (FLR import and video capture)

This is a separate Chrome extension for capturing rendered Full Label Review pages and importing new batches into the local backend.

## Use

1. Start the existing backend with `python app.py` so the schema exists and the admin routes are available.
2. In `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select this `scrapper` folder.
3. Open the original Atlas Capture switchboard, an episode list, or a workboard. Open the Scrapper popup and choose **Capture current page**. Capture the switchboard/episode row and the workboard page to collect the batch relation plus the episode summary, media URL, and timed segments.
4. Enter the backend admin secret in the popup. It is used for the request and is not saved.
5. Choose **Import new batches + download videos**. Scrapper reads known batch codes from `GET /admin/flr/batch-codes`, imports only unseen batches through `POST /admin/flr/import`, and starts downloading their captured videos into `backend/temp_uploads/videos/`. Each saved video has a JSON sidecar with its batch/episode keys, byte count, and checksum. The source URL is fetched by the backend and is never printed.
6. Use **Download videos to backend** to retry video downloads without resending batch metadata.
6. Review the import result in the popup. `POST /admin/flr/import` writes batch, episode, and segment rows to PostgreSQL; the video files are saved alongside the backend and are not stored in the database.

If Atlas-Bypass is currently replacing the source Full Label Review page, temporarily disable Atlas-Bypass while capturing the original site's rendered page. Scrapper does not click Accept, Reserve, Submit, or other source-site controls.

The real import and batch-code routes require the backend admin secret. The video route is also restricted to loopback. Video downloads use the captured short-lived signed URL and are restricted to the observed Atlas Capture R2 media host. Capture the workboard and download promptly before the URL expires. The backend saves files locally and does not import them into the database.
