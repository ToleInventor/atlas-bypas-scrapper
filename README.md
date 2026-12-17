# Scrapper (FLR workboard capture)

Scrapper captures the current Full Label Review workboard `<main>`, imports its episode and segments, and saves its video to the local backend.

## Use

1. Start the backend with `python app.py`.
2. In `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select this `scrapper` folder.
3. Open an original Atlas Capture workboard and click **Capture workboard**. The one action imports the current episode through `POST /admin/flr/import` and saves the video through `POST /temp-upload/video`.
4. The episode key combines the displayed task label and unique media ID. The video filename combines batch, task label, media ID, and a hash of the stable video-object path. A JSON sidecar keeps the original identifiers, description, pay, timing, segment labels, and source page details.

A shared task label or batch code does not suppress a different media ID. Every capture is submitted, and the backend preserves existing assigned work. Video filenames include the media ID and video-object identity so similar names do not overwrite one another. If Atlas-Bypass replaces the source workboard, temporarily disable Atlas-Bypass while capturing the original page.

The local backend allows its import route without a secret for loopback requests. Video saving is loopback-only and restricted to the Atlas Capture media host. Signed media URLs can expire, so capture promptly.
