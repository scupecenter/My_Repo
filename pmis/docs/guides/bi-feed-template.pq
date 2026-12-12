// Power BI / Excel Power Query template for the BI feed (paged JSON). Paste into Home > Advanced Editor.
// Set BaseUrl (the API address that ends before /bi), Dataset (a key from GET {BaseUrl}/bi/datasets) and PageSize.
// BiToken is a Power Query parameter holding the personal API token (scope reports:bi_read). Choose Anonymous when asked for credentials.
let
    BaseUrl  = "https://example.invalid/api",
    Dataset  = "contractor_ranking",
    PageSize = 1000,
    // Incremental refresh: create the RangeStart and RangeEnd parameters (type Date/Time), then add these two values to Query below:
    //   from = DateTime.ToText(RangeStart, "yyyy-MM-dd"), to = DateTime.ToText(RangeEnd, "yyyy-MM-dd")
    GetPage  = (page as number) as record =>
        Json.Document(
            Web.Contents(
                BaseUrl,
                [
                    RelativePath = "bi/datasets/" & Dataset,
                    Headers = [Authorization = "Bearer " & BiToken, Accept = "application/json"],
                    Query = [page = Text.From(page), page_size = Text.From(PageSize)]
                ]
            )
        ),
    Pages = List.Generate(
        () => [p = 1, r = GetPage(1)],
        each [r] <> null,
        each [p = [p] + 1, r = if [r][has_more] then GetPage([p] + 1) else null],
        each [r][rows]
    ),
    Combined = Table.FromRecords(List.Combine(Pages))
in
    Combined
