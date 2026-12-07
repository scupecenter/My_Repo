# Check batches for the merge queue

Every push starts a full check run, so the queue is checked in batches instead of change by change. A batch is 5 or 10 changes, the most urgent first. Nothing is pushed only to start a check.

## Rules

1. Priority first: priority 1 changes fill the first batches; a change of a lower priority waits for its turn.
2. A change stacked on another goes after the change it stacks on, in the same batch or a later one, whatever its own priority. The base is checked first because the stacked change contains it.
3. Batch size: 5 when the queue is busy or the changes are large, 10 when it is quiet. Do not mix sizes inside one pass.
4. Push only real fixes or assigned work. A merge of the base into a change that does not need it re-queues its checks and is not done to make a batch look clean.
5. A red check on a head that already ran is reported once with the failing job. A cancelled batch is not a failure.
6. Only the final-review step merges, reruns or cancels checks.

## Plan a pass

Write the queue to a file, one change per line: `number priority [number of the change it stacks on]`.

```
# queue.txt
2140 1
2151 1 2140
1923 2
```

```
node pmis/tools/checks/merge-batches.mjs --size 5 --file queue.txt
```

The output is the batch list. The tool reads no repository and starts no check; it only orders the queue.
