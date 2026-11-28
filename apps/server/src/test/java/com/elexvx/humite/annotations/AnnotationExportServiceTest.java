// 重新读取实际 Word/Excel 导出，检查引文、笔记、工作表与日期类型，而不只检查文件存在。
// Reopens Word/Excel exports to check quotes, notes, sheets and date types rather than mere file creation.
package com.elexvx.humite.annotations;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.elexvx.humite.annotations.AnnotationExportService.ExportFormat;
import com.elexvx.humite.annotations.AnnotationRepository.Annotation;
import com.elexvx.humite.annotations.AnnotationRepository.AnnotationStyle;
import com.elexvx.humite.annotations.AnnotationRepository.AnnotationType;
import java.io.ByteArrayInputStream;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.i18n.LocaleContextHolder;

class AnnotationExportServiceTest {
    private final AnnotationExportService service = new AnnotationExportService();

    @AfterEach
    void resetLocale() {
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void createsReadableWordExportWithQuotesAndNotes() throws Exception {
        var file = service.export("山川与灯火", "顾远", annotations(), ExportFormat.DOCX);

        assertEquals("《山川与灯火》阅读笔记.docx", file.filename());
        assertEquals(AnnotationExportService.DOCX_MEDIA_TYPE, file.mediaType());
        try (XWPFDocument document = new XWPFDocument(new ByteArrayInputStream(file.content()))) {
            String text = document.getParagraphs().stream().map(paragraph -> paragraph.getText())
                    .reduce("", (left, right) -> left + "\n" + right);
            assertTrue(text.contains("山川与灯火"));
            assertTrue(text.contains("把一天的光慢慢折进书页"));
            assertTrue(text.contains("记住这束光。"));
            assertEquals("Humite", document.getProperties().getCoreProperties().getCreator());
        }
    }

    @Test
    void createsFilterableExcelExportWithTypedDates() throws Exception {
        var file = service.export("山川与灯火", "顾远", annotations(), ExportFormat.XLSX);

        assertEquals("《山川与灯火》阅读笔记.xlsx", file.filename());
        assertEquals(AnnotationExportService.XLSX_MEDIA_TYPE, file.mediaType());
        try (XSSFWorkbook workbook = new XSSFWorkbook(new ByteArrayInputStream(file.content()))) {
            assertEquals(2, workbook.getNumberOfSheets());
        }
    }

    @Test
    void writesExpectedExcelSheetsAndRows() throws Exception {
        var file = service.export("山川与灯火", "顾远", annotations(), ExportFormat.XLSX);

        try (XSSFWorkbook workbook = new XSSFWorkbook(new ByteArrayInputStream(file.content()))) {
            assertEquals("概览", workbook.getSheetName(0));
            assertEquals("批注明细", workbook.getSheetName(1));
            var details = workbook.getSheet("批注明细");
            assertEquals(3, details.getPhysicalNumberOfRows());
            assertEquals("高亮片段", details.getRow(0).getCell(6).getStringCellValue());
            assertEquals("把一天的光慢慢折进书页", details.getRow(1).getCell(6).getStringCellValue());
            assertTrue(org.apache.poi.ss.usermodel.DateUtil.isCellDateFormatted(details.getRow(1).getCell(9)));
            assertTrue(details.getCTWorksheet().isSetAutoFilter());
            var overview = workbook.getSheet("概览");
            assertEquals("COUNTA('批注明细'!A2:A3)", overview.getRow(3).getCell(1).getCellFormula());
            assertEquals("COUNTIF('批注明细'!D2:D3,\"笔记\")", overview.getRow(4).getCell(1).getCellFormula());
            assertEquals(2, overview.getRow(3).getCell(1).getNumericCellValue());
            assertEquals(1, overview.getRow(4).getCell(1).getNumericCellValue());
        }
    }

    @Test
    void createsEnglishWordExportAndHandlesEmptyAndUntitledFallbacks() throws Exception {
        var file = service.export("Mountains and Lanterns", "Gu Yuan", annotations(), ExportFormat.DOCX, Locale.ENGLISH);

        assertEquals("Mountains and Lanterns - Reading Notes.docx", file.filename());
        assertEquals(AnnotationExportService.DOCX_MEDIA_TYPE, file.mediaType());
        try (XWPFDocument document = new XWPFDocument(new ByteArrayInputStream(file.content()))) {
            String text = document.getParagraphs().stream().map(paragraph -> paragraph.getText())
                    .reduce("", (left, right) -> left + "\n" + right);
            assertTrue(text.contains("Humite · Reading Excerpts"));
            assertTrue(text.contains("Gu Yuan  ·  2 annotations  ·  Exported "));
            assertTrue(text.contains("Highlight Note"));
            assertTrue(text.contains("Note  记住这束光。"));
            String footerText = document.getFooterList().stream()
                    .flatMap(f -> f.getParagraphs().stream())
                    .map(p -> p.getText())
                    .reduce("", (left, right) -> left + right);
            assertTrue(footerText.contains("Exported by Humite"));
            assertEquals("Mountains and Lanterns · Reading Notes",
                    document.getProperties().getCoreProperties().getTitle());
            assertEquals("Humite Reading Annotations Export",
                    document.getProperties().getCoreProperties().getSubject());
        }

        var untitledEn = service.export("   ", null, annotations(), ExportFormat.DOCX, Locale.ENGLISH);
        assertEquals("Untitled Book - Reading Notes.docx", untitledEn.filename());
        var untitledZh = service.export(null, null, annotations(), ExportFormat.DOCX, Locale.SIMPLIFIED_CHINESE);
        assertEquals("《未命名书籍》阅读笔记.docx", untitledZh.filename());

        IllegalArgumentException emptyEn = assertThrows(IllegalArgumentException.class,
                () -> service.export("Title", "Author", List.of(), ExportFormat.XLSX, Locale.ENGLISH));
        assertEquals("No annotations available to export", emptyEn.getMessage());
        IllegalArgumentException emptyZh = assertThrows(IllegalArgumentException.class,
                () -> service.export("Title", "Author", List.of(), ExportFormat.XLSX, Locale.SIMPLIFIED_CHINESE));
        assertEquals("没有可导出的批注", emptyZh.getMessage());
    }

    @Test
    void createsEnglishExcelExportWithSynchronizedSheetNamesAndEvaluatedFormulas() throws Exception {
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        var file = service.export("Mountains and Lanterns", "Gu Yuan", annotations(), ExportFormat.XLSX);

        assertEquals("Mountains and Lanterns - Reading Notes.xlsx", file.filename());
        try (XSSFWorkbook workbook = new XSSFWorkbook(new ByteArrayInputStream(file.content()))) {
            assertEquals("Overview", workbook.getSheetName(0));
            assertEquals("Annotation Details", workbook.getSheetName(1));
            assertTrue(workbook.getSheetName(1).length() <= 31);

            var details = workbook.getSheet("Annotation Details");
            assertEquals("#", details.getRow(0).getCell(0).getStringCellValue());
            assertEquals("Book Title", details.getRow(0).getCell(1).getStringCellValue());
            assertEquals("Highlight", details.getRow(0).getCell(6).getStringCellValue());
            assertEquals("Note", details.getRow(1).getCell(3).getStringCellValue());
            assertEquals("Highlight", details.getRow(1).getCell(4).getStringCellValue());
            assertEquals("Yellow", details.getRow(1).getCell(5).getStringCellValue());
            assertEquals("Highlight", details.getRow(2).getCell(3).getStringCellValue());
            assertEquals("Underline", details.getRow(2).getCell(4).getStringCellValue());
            assertEquals("Green", details.getRow(2).getCell(5).getStringCellValue());

            var overview = workbook.getSheet("Overview");
            assertEquals("Author", overview.getRow(2).getCell(0).getStringCellValue());
            assertEquals("Total Annotations", overview.getRow(3).getCell(0).getStringCellValue());
            assertEquals("COUNTA('Annotation Details'!A2:A3)", overview.getRow(3).getCell(1).getCellFormula());
            assertEquals("COUNTIF('Annotation Details'!D2:D3,\"Note\")", overview.getRow(4).getCell(1).getCellFormula());
            assertEquals("COUNTIF('Annotation Details'!E2:E3,\"Highlight\")", overview.getRow(5).getCell(1).getCellFormula());
            assertEquals("COUNTIF('Annotation Details'!E2:E3,\"Underline\")", overview.getRow(6).getCell(1).getCellFormula());
            assertEquals("COUNTIF('Annotation Details'!E2:E3,\"Bold\")", overview.getRow(7).getCell(1).getCellFormula());

            assertEquals(CellType.NUMERIC, overview.getRow(3).getCell(1).getCachedFormulaResultType());
            assertEquals(2.0, overview.getRow(3).getCell(1).getNumericCellValue());
            assertEquals(1.0, overview.getRow(4).getCell(1).getNumericCellValue());
            assertEquals(1.0, overview.getRow(5).getCell(1).getNumericCellValue());
            assertEquals(1.0, overview.getRow(6).getCell(1).getNumericCellValue());
            assertEquals(0.0, overview.getRow(7).getCell(1).getNumericCellValue());
        }
    }

    private List<Annotation> annotations() {
        OffsetDateTime created = OffsetDateTime.parse("2026-08-21T03:00:00+08:00");
        return List.of(
                new Annotation(UUID.randomUUID(), UUID.randomUUID(), "山川与灯火", "顾远", AnnotationType.NOTE,
                        "epubcfi(/6/2!/4/2)", "把一天的光慢慢折进书页", "记住这束光。",
                        AnnotationStyle.HIGHLIGHT, "YELLOW", created, created),
                new Annotation(UUID.randomUUID(), UUID.randomUUID(), "山川与灯火", "顾远", AnnotationType.HIGHLIGHT,
                        "epubcfi(/6/2!/4/4)", "这里有人生活过", null,
                        AnnotationStyle.UNDERLINE, "GREEN", created.plusMinutes(5), created.plusMinutes(5)));
    }
}
