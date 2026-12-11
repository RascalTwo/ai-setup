# Estimating agent work

**Estimate agent work as a count of gate runs, not of keystrokes.** The first dispatcher
pilot (`ts-legend-counts-follow-filter`) was estimated at 60 minutes the way a person
would be: 25 for the change, 15 for harness checks, the rest for gate runs and a re-read.
It took about 16 minutes to the review request. The edit itself (one shared predicate, one
rewritten helper, the comments) took minutes; the time went on about five suite runs of
20-90 s and one harness detour (a new check re-selected an already-selected task, which
cycles the inspector size and broke a later, unrelated check).

So: keep edit time small, add ~90 s per full `check-gate.sh` run (plan on 3-5, including a
mutation run to prove each new check can fail), and add ~5 minutes for one unexpected
interaction with the existing suite. Add the human's own steps (a browser demo, the
review round) on top; they are theirs, not yours. When the task asks for the actual time
and there are no sessions, the clock from the run folder's creation to the review request
is the measure. Record it in the task's final comment either way.
