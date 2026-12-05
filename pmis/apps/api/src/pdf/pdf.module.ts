import { Module } from '@nestjs/common';
import { PdfService } from './pdf.service';

/** The PDF engine (Chromium on the server). Import it where a PDF is built from HTML. */
@Module({ providers: [PdfService], exports: [PdfService] })
export class PdfModule {}
