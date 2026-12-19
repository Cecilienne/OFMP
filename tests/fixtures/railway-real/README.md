# Public railway trace fixtures

© OpenStreetMap contributors, licensed under ODbL 1.0. Each JSON file records its Overpass query URL, download time, geographic bounds and local metric projection. The preparation script follows connected ways and records the resulting chains; the audit names the selected chain explicitly.

- `thirsk-mainline`: East Coast Main Line, rural mainline alignment.
- `newcastle-mainline`: East Coast Main Line, urban/station approaches.
- `bernina-mountain`: narrow-gauge mountain railway near Poschiavo.
- `queens-subway`: New York urban railway.
- `portland-light-rail`: Portland MAX light rail.
- `shanghai-subway`: Shanghai metro Line 7.

These are sampled map traces, not engineering alignment records. They contain no certified circular/transition stationing or fixed curvature-rate metadata. Audit parameters are geometric test envelopes; they do not certify that an entire downloaded chain meets a country's design standard. Exact compliance and preservation are checked separately with known analytic line/circle/Euler fixtures and stored alignments.

The real-trace audit compares original nodes, dense subdivision with small jitter, and simplified/displaced nodes. Source-node residual is reported separately from distance to the polygonal chords: a correct circle can pass through its original nodes while naturally departing from their straight chords.
