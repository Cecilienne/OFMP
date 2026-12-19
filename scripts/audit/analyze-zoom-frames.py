import cv2
import os
import sys
import numpy as np

video = cv2.VideoCapture(sys.argv[1])
frames = []
while True:
    ok, frame = video.read()
    if not ok:
        break
    frames.append(cv2.resize(frame, (270, 600), interpolation=cv2.INTER_AREA))
print('decoded frames:', len(frames), 'fps:', video.get(cv2.CAP_PROP_FPS))
scores = []
def edge_density(block):
    gray = cv2.cvtColor(block, cv2.COLOR_BGR2GRAY)
    return np.count_nonzero(cv2.Canny(gray, 18, 45)) / gray.size

dropouts = set()
for index in range(1, len(frames) - 1):
    previous, current, following = frames[index - 1:index + 2]
    # Consolidate consecutive blank frames, which differ little from their
    # immediate neighbors, by also examining more distant frames.
    before = frames[max(0, index - 3)]
    after = frames[min(len(frames) - 1, index + 3)]
    for y in range(100, 400, 50):
        bands = [frame[y:y+100, 16:254] for frame in (before, current, after)]
        previous_edges, current_edges, following_edges = map(edge_density, bands)
        if min(previous_edges, following_edges) > .016 and current_edges < .0015:
            dropouts.add(index)
    for y in range(80, 480, 80):
        for x in range(0, 270, 54):
            a, b, c = [f[y:y+80, x:x+54] for f in (previous, current, following)]
            before = np.mean(cv2.absdiff(a, b))
            after = np.mean(cv2.absdiff(c, b))
            baseline = np.mean(cv2.absdiff(a, c))
            score = min(before, after) - baseline * .65
            if score > 12:
                scores.append((round(float(score), 1), index, x, y))
print('candidate blocks:', len(scores), 'candidate frames:', len(set(s[1] for s in scores)))
print('low-detail candidate frames:', sorted(dropouts))
print('highest scores:', sorted(scores, reverse=True)[:12])
if len(sys.argv) > 2:
    os.makedirs(sys.argv[2], exist_ok=True)
    candidates = dropouts | {index for _, index, _, _ in sorted(scores, reverse=True)[:12]}
    video.set(cv2.CAP_PROP_POS_FRAMES, 0)
    for index in range(max(candidates, default=-1) + 1):
        ok, frame = video.read()
        if not ok:
            break
        if index in candidates:
            cv2.imwrite(os.path.join(sys.argv[2], str(index) + '.png'), frame)
