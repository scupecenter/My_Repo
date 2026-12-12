-- GAP-5 announcement read analytics (migration 3903). ann_read_count reads the recipients shown an announcement from the
-- sessions data; it answers under the same results right as the rest of the announcement results (ann_can_read_results:
-- the sender or a System Admin). Anyone else gets 0 - the same convention as the other announcement counts.

-- @case AN-01
-- @title Alice (a recipient, not the sender) asks the read count of notice A
-- @category announcement-results
-- @actor ALICE
-- @region 1
-- @expect output 0
SELECT ann_read_count('{{ANN_A}}');
-- @end

-- @case AN-02
-- @title Carol (a recipient, not the sender) asks the read count of notice A
-- @category announcement-results
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT ann_read_count('{{ANN_A}}');
-- @end

-- @case AN-03
-- @title Bob (not a recipient of notice B) asks its read count
-- @category announcement-results
-- @actor BOB
-- @region 1
-- @expect output 0
SELECT ann_read_count('{{ANN_B}}');
-- @end
