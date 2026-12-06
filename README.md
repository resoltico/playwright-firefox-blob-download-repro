# Firefox Blob download after one-shot route fulfillment

This standalone Node script starts a loopback server and generates synthetic bytes. It compares a one-shot fulfilled route, a persistent fulfilled route, and a real browser response delayed in JavaScript. Each trial verifies the response digest and the Blob anchor click. Downloads that emit a native event must have the expected filename and bytes. The Blob URL remains live until the page closes.

```sh
npm install
npx playwright install firefox
npm run repro -- 65
```

The script prints the count for each condition. It returns a nonzero exit status if any condition misses a download event. Set `DEBUG=pw:protocol` locally to inspect browser events.

The manifest pins Playwright 1.65.2. To compare with the original 1.64.1 environment, run `npm install --no-save playwright@1.64.1`, then install that version’s Firefox and rerun the script.
