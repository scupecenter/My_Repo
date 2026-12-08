EN: Ten `db/sql` mirrors had drifted from their migrations - three in substance (0256 and 0561 missed the data-reset patch, 0659 missed the `deleted_at IS NULL` owner filter of the scheduled-export mail), seven in comments only - and 0422 had no mirror at all. The mirrors now match the migrations byte for byte (the migration is what runs; merged migrations are never edited). No behavior change to the live system.

AR:
عشر نسخ مرآة في `db/sql` انحرفت عن هجراتها - ثلاث في الجوهر (0256 و0561 فاتهما رقعة إعادة الضبط، و0659 فاته مرشح `deleted_at IS NULL` لبريد التصدير المجدول) وسبع في التعليقات فقط - و0422 لم تكن لها مرآة أصلاً. النسخ المرآة تطابق الهجرات الآن بايت بايت (الهجرة هي ما يعمل؛ الهجرات المدموجة لا تُحرّر أبداً). لا تغيير في سلوك النظام الحي.
