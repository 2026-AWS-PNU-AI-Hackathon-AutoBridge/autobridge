package io.autobridge.api.artifact.export;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class CsvTest {
  @Test
  void neutralizesFormulaTextButKeepsNumbers() {
    assertEquals("\"'=HYPERLINK(\"\"x\"\")\"", Csv.cell("=HYPERLINK(\"x\")"));
    assertEquals("'@SUM(A1)", Csv.cell("@SUM(A1)"));
    assertEquals("'+cmd", Csv.cell("+cmd"));
    assertEquals("-5", Csv.cell("-5"));
    assertEquals("-0.25", Csv.cell(new BigDecimal("-0.25")));
    assertEquals("평균 전압", Csv.cell("평균 전압"));
  }
}
