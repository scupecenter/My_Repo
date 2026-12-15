EN: Move the BI dataset-source contract from bi/ to common/ so pmo-reports implements it from the lower common layer instead of importing bi, while the BI feed keeps wiring the PMO source in one direction; one owner, one direction, no behaviour change.

AR:
نقل عقد مصدر مجموعات بيانات BI من bi/ إلى common/ لكي تنفّذه تقارير PMO من طبقة common الأدنى بدل استيراد bi، مع بقاء تغذية BI موصّلة بمصدر PMO في اتجاه واحد؛ مالك واحد واتجاه واحد بلا تغيير في السلوك.
