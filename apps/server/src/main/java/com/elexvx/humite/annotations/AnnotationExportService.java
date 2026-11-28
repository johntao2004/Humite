package com.elexvx.humite.annotations;

import com.elexvx.humite.annotations.AnnotationRepository.Annotation;
import com.elexvx.humite.annotations.AnnotationRepository.AnnotationStyle;
import com.elexvx.humite.annotations.AnnotationRepository.AnnotationType;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.RequestLocaleResolver;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigInteger;
import java.time.format.DateTimeFormatter;
import java.util.Comparator;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import org.apache.poi.ss.usermodel.BorderStyle;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.FillPatternType;
import org.apache.poi.ss.usermodel.Font;
import org.apache.poi.ss.usermodel.HorizontalAlignment;
import org.apache.poi.ss.usermodel.IndexedColors;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.VerticalAlignment;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.ss.util.WorkbookUtil;
import org.apache.poi.xssf.usermodel.XSSFCellStyle;
import org.apache.poi.xssf.usermodel.XSSFColor;
import org.apache.poi.xssf.usermodel.XSSFFont;
import org.apache.poi.xssf.usermodel.XSSFSheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xwpf.usermodel.ParagraphAlignment;
import org.apache.poi.xwpf.usermodel.UnderlinePatterns;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xwpf.usermodel.XWPFFooter;
import org.apache.poi.xwpf.usermodel.XWPFParagraph;
import org.apache.poi.xwpf.usermodel.XWPFRun;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTPageMar;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTPageSz;
import org.openxmlformats.schemas.wordprocessingml.x2006.main.CTSectPr;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
// 把已筛选批注转换为 DOCX/XLSX；用户访问控制由调用方在传入数据前执行。
// Converts selected annotations to DOCX/XLSX; callers enforce user access before passing the data.
public class AnnotationExportService {
    static final String DOCX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    static final String XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private static final String PRIMARY = "C9704D";
    private static final String INK = "2A2722";
    private static final String MUTED = "756E64";
    private static final String PAPER = "FAF7F0";
    private static final String CJK_FONT = "Arial Unicode MS";

    private final HumiteMessages messages;

    public AnnotationExportService() {
        this((HumiteMessages) null);
    }

    @Autowired
    public AnnotationExportService(ObjectProvider<HumiteMessages> messagesProvider) {
        this(messagesProvider == null ? null : messagesProvider.getIfAvailable());
    }

    AnnotationExportService(HumiteMessages messages) {
        this.messages = messages != null ? messages : HumiteMessages.defaultInstance();
    }

    public ExportedFile export(String title, String author, List<Annotation> source, ExportFormat format) {
        return export(title, author, source, format, messages.currentLocale());
    }

    public ExportedFile export(String title, String author, List<Annotation> source, ExportFormat format, Locale locale) {
        Locale target = normalizeLocale(locale);
        List<Annotation> annotations = source.stream()
                .filter(annotation -> annotation.type() != AnnotationType.BOOKMARK)
                .sorted(Comparator.comparing(Annotation::createdAt).thenComparing(Annotation::id))
                .toList();
        if (annotations.isEmpty()) {
            throw new IllegalArgumentException(messages.get(target, "annotations.export.empty"));
        }
        String safeTitle = sanitizeFilename(title, target);
        String displayTitle = title == null || title.isBlank()
                ? messages.get(target, "annotations.export.untitled_book") : title;
        String displayAuthor = author == null ? "" : author;
        return switch (format) {
            case DOCX -> new ExportedFile(messages.get(target, "annotations.export.filename.docx", safeTitle),
                    DOCX_MEDIA_TYPE, createWord(displayTitle, displayAuthor, annotations, target));
            case XLSX -> new ExportedFile(messages.get(target, "annotations.export.filename.xlsx", safeTitle),
                    XLSX_MEDIA_TYPE, createExcel(displayTitle, displayAuthor, annotations, target));
        };
    }

    private byte[] createWord(String title, String author, List<Annotation> annotations, Locale locale) {
        DateTimeFormatter dateTime = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm", locale);
        try (XWPFDocument document = new XWPFDocument(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            configurePage(document);
            document.getProperties().getCoreProperties().setTitle(messages.get(locale, "annotations.export.doc_title", title));
            document.getProperties().getCoreProperties().setSubjectProperty(messages.get(locale, "annotations.export.doc_subject"));
            document.getProperties().getCoreProperties().setCreator("Humite");

            XWPFParagraph kicker = document.createParagraph();
            kicker.setAlignment(ParagraphAlignment.CENTER);
            kicker.setSpacingAfter(140);
            addRun(kicker, messages.get(locale, "annotations.export.kicker"), 10, PRIMARY, true);

            XWPFParagraph heading = document.createParagraph();
            heading.setAlignment(ParagraphAlignment.CENTER);
            heading.setSpacingAfter(100);
            addRun(heading, title, 24, INK, true);

            XWPFParagraph metadata = document.createParagraph();
            metadata.setAlignment(ParagraphAlignment.CENTER);
            metadata.setSpacingAfter(360);
            addRun(metadata, messages.get(locale, "annotations.export.meta",
                    author, String.valueOf(annotations.size()), dateTime.format(java.time.OffsetDateTime.now())),
                    10, MUTED, false);

            int index = 1;
            for (Annotation annotation : annotations) {
                XWPFParagraph label = document.createParagraph();
                label.setSpacingBefore(index == 1 ? 0 : 240);
                label.setSpacingAfter(100);
                addRun(label, String.format(Locale.ROOT, "%02d", index) + "  " + label(annotation, locale)
                        + "  ·  " + dateTime.format(annotation.createdAt()), 10, PRIMARY, true);

                if (annotation.quote() != null && !annotation.quote().isBlank()) {
                    XWPFParagraph quote = document.createParagraph();
                    quote.setIndentationLeft(360);
                    quote.setIndentationRight(240);
                    quote.setSpacingAfter(annotation.note() == null || annotation.note().isBlank() ? 120 : 80);
                    quote.setSpacingBetween(1.25);
                    XWPFRun quoteRun = addRun(quote,
                            messages.get(locale, "annotations.export.quote", annotation.quote().trim()),
                            12, INK, false);
                    styleAnnotationRun(quoteRun, annotation);
                }
                if (annotation.note() != null && !annotation.note().isBlank()) {
                    XWPFParagraph note = document.createParagraph();
                    note.setIndentationLeft(360);
                    note.setSpacingAfter(120);
                    note.setSpacingBetween(1.2);
                    addRun(note, messages.get(locale, "annotations.export.note_prefix") + "  ", 10, MUTED, true);
                    addRun(note, annotation.note().trim(), 11, INK, false);
                }
                index += 1;
            }

            XWPFFooter footer = document.createFooter(org.apache.poi.wp.usermodel.HeaderFooterType.DEFAULT);
            XWPFParagraph footerParagraph = footer.createParagraph();
            footerParagraph.setAlignment(ParagraphAlignment.CENTER);
            addRun(footerParagraph, messages.get(locale, "annotations.export.footer"), 9, MUTED, false);
            document.write(output);
            return output.toByteArray();
        } catch (IOException exception) {
            throw new IllegalStateException(messages.get(locale, "annotations.export.word_failed"), exception);
        }
    }

    private byte[] createExcel(String title, String author, List<Annotation> annotations, Locale locale) {
        try (XSSFWorkbook workbook = new XSSFWorkbook(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            workbook.getProperties().getCoreProperties().setTitle(messages.get(locale, "annotations.export.doc_title", title));
            workbook.getProperties().getCoreProperties().setCreator("Humite");
            String overviewName = WorkbookUtil.createSafeSheetName(messages.get(locale, "annotations.export.sheet.overview"));
            String detailsName = WorkbookUtil.createSafeSheetName(messages.get(locale, "annotations.export.sheet.details"));
            XSSFSheet overview = workbook.createSheet(overviewName);
            XSSFSheet details = workbook.createSheet(detailsName);
            overview.setDisplayGridlines(false);
            details.setDisplayGridlines(false);
            writeOverview(workbook, overview, detailsName, title, author, annotations, locale);
            writeDetails(workbook, details, title, author, annotations, locale);
            workbook.getCreationHelper().createFormulaEvaluator().evaluateAll();
            workbook.setActiveSheet(0);
            workbook.setForceFormulaRecalculation(true);
            workbook.write(output);
            return output.toByteArray();
        } catch (IOException exception) {
            throw new IllegalStateException(messages.get(locale, "annotations.export.excel_failed"), exception);
        }
    }

    private void writeOverview(XSSFWorkbook workbook, XSSFSheet sheet, String detailsSheetName,
                               String title, String author, List<Annotation> annotations, Locale locale) {
        DateTimeFormatter dateTime = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm", locale);
        sheet.setColumnWidth(0, 18 * 256);
        sheet.setColumnWidth(1, 34 * 256);
        sheet.addMergedRegion(new CellRangeAddress(0, 0, 0, 3));
        Cell titleCell = sheet.createRow(0).createCell(0);
        titleCell.setCellValue(messages.get(locale, "annotations.export.doc_title", title));
        titleCell.setCellStyle(titleStyle(workbook));
        int lastDetailRow = Math.max(2, annotations.size() + 1);
        String noteTypeLabel = typeLabel(AnnotationType.NOTE, locale);
        String highlightStyleLabel = styleLabel(AnnotationStyle.HIGHLIGHT, locale);
        String underlineStyleLabel = styleLabel(AnnotationStyle.UNDERLINE, locale);
        String boldStyleLabel = styleLabel(AnnotationStyle.BOLD, locale);
        String detailsSheetRef = "'" + detailsSheetName.replace("'", "''") + "'";
        String[] labels = {
                messages.get(locale, "annotations.export.overview.author"),
                messages.get(locale, "annotations.export.overview.total"),
                noteTypeLabel,
                highlightStyleLabel,
                underlineStyleLabel,
                boldStyleLabel,
                messages.get(locale, "annotations.export.overview.exported_at")
        };
        String[] values = {author, null, null, null, null, null, dateTime.format(java.time.OffsetDateTime.now())};
        String[] formulas = {
                null,
                "COUNTA(" + detailsSheetRef + "!A2:A" + lastDetailRow + ")",
                "COUNTIF(" + detailsSheetRef + "!D2:D" + lastDetailRow + ",\"" + escapeFormulaString(noteTypeLabel) + "\")",
                "COUNTIF(" + detailsSheetRef + "!E2:E" + lastDetailRow + ",\"" + escapeFormulaString(highlightStyleLabel) + "\")",
                "COUNTIF(" + detailsSheetRef + "!E2:E" + lastDetailRow + ",\"" + escapeFormulaString(underlineStyleLabel) + "\")",
                "COUNTIF(" + detailsSheetRef + "!E2:E" + lastDetailRow + ",\"" + escapeFormulaString(boldStyleLabel) + "\")",
                null,
        };
        CellStyle labelStyle = summaryLabelStyle(workbook);
        CellStyle valueStyle = summaryValueStyle(workbook);
        for (int index = 0; index < labels.length; index += 1) {
            Row row = sheet.createRow(index + 2);
            row.setHeightInPoints(25);
            Cell label = row.createCell(0);
            label.setCellValue(labels[index]);
            label.setCellStyle(labelStyle);
            Cell value = row.createCell(1);
            if (formulas[index] != null) value.setCellFormula(formulas[index]);
            else value.setCellValue(values[index]);
            value.setCellStyle(valueStyle);
        }
        sheet.createFreezePane(0, 2);
    }

    private void writeDetails(XSSFWorkbook workbook, XSSFSheet sheet, String title, String author,
                              List<Annotation> annotations, Locale locale) {
        String[] headers = {
                messages.get(locale, "annotations.export.header.index"),
                messages.get(locale, "annotations.export.header.title"),
                messages.get(locale, "annotations.export.header.author"),
                messages.get(locale, "annotations.export.header.type"),
                messages.get(locale, "annotations.export.header.style"),
                messages.get(locale, "annotations.export.header.color"),
                messages.get(locale, "annotations.export.header.quote"),
                messages.get(locale, "annotations.export.header.note"),
                messages.get(locale, "annotations.export.header.locator"),
                messages.get(locale, "annotations.export.header.created_at"),
                messages.get(locale, "annotations.export.header.updated_at")
        };
        Row header = sheet.createRow(0);
        header.setHeightInPoints(28);
        CellStyle headerStyle = tableHeaderStyle(workbook);
        for (int column = 0; column < headers.length; column += 1) {
            Cell cell = header.createCell(column);
            cell.setCellValue(headers[column]);
            cell.setCellStyle(headerStyle);
        }
        CellStyle body = tableBodyStyle(workbook);
        CellStyle date = dateStyle(workbook);
        for (int index = 0; index < annotations.size(); index += 1) {
            Annotation annotation = annotations.get(index);
            Row row = sheet.createRow(index + 1);
            row.setHeightInPoints(44);
            Object[] values = {
                    index + 1, title, author, typeLabel(annotation.type(), locale),
                    styleLabel(annotation.style(), locale), colorLabel(annotation.color(), locale),
                    annotation.quote(), annotation.note(), annotation.locator()
            };
            for (int column = 0; column < values.length; column += 1) {
                Cell cell = row.createCell(column);
                if (values[column] instanceof Number number) cell.setCellValue(number.doubleValue());
                else cell.setCellValue(values[column] == null ? "" : values[column].toString());
                cell.setCellStyle(body);
            }
            Cell created = row.createCell(9);
            created.setCellValue(Date.from(annotation.createdAt().toInstant()));
            created.setCellStyle(date);
            Cell updated = row.createCell(10);
            updated.setCellValue(Date.from(annotation.updatedAt().toInstant()));
            updated.setCellStyle(date);
        }
        int[] widths = {8, 24, 18, 14, 12, 12, 58, 48, 34, 20, 20};
        for (int column = 0; column < widths.length; column += 1) sheet.setColumnWidth(column, widths[column] * 256);
        sheet.createFreezePane(0, 1);
        sheet.setAutoFilter(new CellRangeAddress(0, annotations.size(), 0, headers.length - 1));
    }

    private void configurePage(XWPFDocument document) {
        CTSectPr section = document.getDocument().getBody().isSetSectPr()
                ? document.getDocument().getBody().getSectPr() : document.getDocument().getBody().addNewSectPr();
        CTPageSz size = section.isSetPgSz() ? section.getPgSz() : section.addNewPgSz();
        size.setW(BigInteger.valueOf(12_240));
        size.setH(BigInteger.valueOf(15_840));
        CTPageMar margin = section.isSetPgMar() ? section.getPgMar() : section.addNewPgMar();
        margin.setTop(BigInteger.valueOf(1_440));
        margin.setRight(BigInteger.valueOf(1_440));
        margin.setBottom(BigInteger.valueOf(1_440));
        margin.setLeft(BigInteger.valueOf(1_440));
        margin.setHeader(BigInteger.valueOf(708));
        margin.setFooter(BigInteger.valueOf(708));
    }

    private XWPFRun addRun(XWPFParagraph paragraph, String text, int size, String color, boolean bold) {
        XWPFRun run = paragraph.createRun();
        run.setText(text == null ? "" : text);
        run.setFontFamily(CJK_FONT);
        run.setFontFamily(CJK_FONT, XWPFRun.FontCharRange.eastAsia);
        run.setFontSize(size);
        run.setColor(color);
        run.setBold(bold);
        return run;
    }

    private void styleAnnotationRun(XWPFRun run, Annotation annotation) {
        String color = highlightHex(annotation.color());
        if (annotation.style() == AnnotationStyle.BOLD) run.setBold(true);
        if (annotation.style() == AnnotationStyle.UNDERLINE) {
            run.setUnderline(UnderlinePatterns.SINGLE);
            run.setUnderlineColor(color);
        }
        if (annotation.style() == AnnotationStyle.HIGHLIGHT) {
            var properties = run.getCTR().isSetRPr() ? run.getCTR().getRPr() : run.getCTR().addNewRPr();
            var shading = properties.addNewShd();
            shading.setFill(color);
        }
    }

    private XSSFCellStyle titleStyle(XSSFWorkbook workbook) {
        XSSFCellStyle style = workbook.createCellStyle();
        XSSFFont font = workbook.createFont();
        font.setFontName(CJK_FONT);
        font.setFontHeightInPoints((short) 20);
        font.setBold(true);
        font.setColor(new XSSFColor(hex(INK), null));
        style.setFont(font);
        style.setVerticalAlignment(VerticalAlignment.CENTER);
        style.setFillForegroundColor(new XSSFColor(hex(PAPER), null));
        style.setFillPattern(FillPatternType.SOLID_FOREGROUND);
        return style;
    }

    private XSSFCellStyle summaryLabelStyle(XSSFWorkbook workbook) {
        XSSFCellStyle style = baseCellStyle(workbook, true);
        style.setFillForegroundColor(new XSSFColor(hex("EFE7DB"), null));
        style.setFillPattern(FillPatternType.SOLID_FOREGROUND);
        return style;
    }

    private XSSFCellStyle summaryValueStyle(XSSFWorkbook workbook) {
        return baseCellStyle(workbook, false);
    }

    private XSSFCellStyle tableHeaderStyle(XSSFWorkbook workbook) {
        XSSFCellStyle style = baseCellStyle(workbook, true);
        style.setAlignment(HorizontalAlignment.CENTER);
        style.setFillForegroundColor(new XSSFColor(hex(PRIMARY), null));
        style.setFillPattern(FillPatternType.SOLID_FOREGROUND);
        Font font = workbook.createFont();
        font.setFontName(CJK_FONT);
        font.setFontHeightInPoints((short) 10);
        font.setBold(true);
        font.setColor(IndexedColors.WHITE.getIndex());
        style.setFont(font);
        return style;
    }

    private XSSFCellStyle tableBodyStyle(XSSFWorkbook workbook) {
        XSSFCellStyle style = baseCellStyle(workbook, false);
        style.setWrapText(true);
        style.setVerticalAlignment(VerticalAlignment.TOP);
        return style;
    }

    private XSSFCellStyle dateStyle(XSSFWorkbook workbook) {
        XSSFCellStyle style = tableBodyStyle(workbook);
        style.setDataFormat(workbook.createDataFormat().getFormat("yyyy-mm-dd hh:mm"));
        return style;
    }

    private XSSFCellStyle baseCellStyle(XSSFWorkbook workbook, boolean bold) {
        XSSFCellStyle style = workbook.createCellStyle();
        XSSFFont font = workbook.createFont();
        font.setFontName(CJK_FONT);
        font.setFontHeightInPoints((short) 10);
        font.setBold(bold);
        font.setColor(new XSSFColor(hex(INK), null));
        style.setFont(font);
        style.setVerticalAlignment(VerticalAlignment.CENTER);
        style.setBorderTop(BorderStyle.THIN);
        style.setBorderRight(BorderStyle.THIN);
        style.setBorderBottom(BorderStyle.THIN);
        style.setBorderLeft(BorderStyle.THIN);
        style.setTopBorderColor(IndexedColors.GREY_25_PERCENT.getIndex());
        style.setRightBorderColor(IndexedColors.GREY_25_PERCENT.getIndex());
        style.setBottomBorderColor(IndexedColors.GREY_25_PERCENT.getIndex());
        style.setLeftBorderColor(IndexedColors.GREY_25_PERCENT.getIndex());
        return style;
    }

    private String label(Annotation annotation, Locale locale) {
        return annotation.type() == AnnotationType.NOTE
                ? messages.get(locale, "annotations.export.label.highlight_note")
                : styleLabel(annotation.style(), locale);
    }

    private String typeLabel(AnnotationType type, Locale locale) {
        return switch (type) {
            case NOTE -> messages.get(locale, "annotations.export.type.note");
            case HIGHLIGHT -> messages.get(locale, "annotations.export.type.highlight");
            case BOOKMARK -> messages.get(locale, "annotations.export.type.bookmark");
        };
    }

    private String styleLabel(AnnotationStyle style, Locale locale) {
        return switch (style) {
            case HIGHLIGHT -> messages.get(locale, "annotations.export.style.highlight");
            case UNDERLINE -> messages.get(locale, "annotations.export.style.underline");
            case BOLD -> messages.get(locale, "annotations.export.style.bold");
        };
    }

    private String colorLabel(String color, Locale locale) {
        if (color == null) return messages.get(locale, "annotations.export.color.yellow");
        return switch (color) {
            case "GREEN", "TEAL" -> messages.get(locale, "annotations.export.color.green");
            case "PINK" -> messages.get(locale, "annotations.export.color.pink");
            case "BLUE" -> messages.get(locale, "annotations.export.color.blue");
            case "ORANGE", "CORAL" -> messages.get(locale, "annotations.export.color.orange");
            default -> messages.get(locale, "annotations.export.color.yellow");
        };
    }

    private String highlightHex(String color) {
        if (color == null) return "FFF36D";
        return switch (color) {
            case "GREEN", "TEAL" -> "A7F3A1";
            case "PINK" -> "FFB3D1";
            case "BLUE" -> "A9E7FF";
            case "ORANGE", "CORAL" -> "FFC47A";
            default -> "FFF36D";
        };
    }

    private byte[] hex(String value) {
        return new byte[] {(byte) Integer.parseInt(value.substring(0, 2), 16),
                (byte) Integer.parseInt(value.substring(2, 4), 16),
                (byte) Integer.parseInt(value.substring(4, 6), 16)};
    }

    private String sanitizeFilename(String title, Locale locale) {
        String untitled = messages.get(locale, "annotations.export.untitled_book");
        String sanitized = title == null ? untitled : title.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        return sanitized.isBlank() ? untitled : sanitized.substring(0, Math.min(sanitized.length(), 80));
    }

    private static Locale normalizeLocale(Locale locale) {
        if (locale != null && RequestLocaleResolver.EN.getLanguage().equalsIgnoreCase(locale.getLanguage())) {
            return RequestLocaleResolver.EN;
        }
        return RequestLocaleResolver.ZH_CN;
    }

    private static String escapeFormulaString(String value) {
        return value.replace("\"", "\"\"");
    }

    public enum ExportFormat { DOCX, XLSX }
    public record ExportedFile(String filename, String mediaType, byte[] content) {}
}
