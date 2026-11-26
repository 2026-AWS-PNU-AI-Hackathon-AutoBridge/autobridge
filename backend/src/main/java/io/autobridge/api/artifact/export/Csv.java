package io.autobridge.api.artifact.export;

import java.math.BigDecimal;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/** 산출물 CSV 공통: RFC 4180 따옴표 처리 · 수식 주입 막기. */
final class Csv {
  private static final Pattern NUMBER = Pattern.compile("[-+]?\\d+(\\.\\d+)?([eE][-+]?\\d+)?");

  private Csv() {}

  static List<String> columns(String names) {
    return List.of(names.split(","));
  }

  static String row(Object... values) {
    return row(Arrays.asList(values));
  }

  static String row(List<?> values) {
    return values.stream().map(Csv::cell).collect(Collectors.joining(",")) + "\r\n";
  }

  static String cell(Object value) {
    if (value == null) return "";
    String text = value instanceof BigDecimal number ? number.toPlainString() : value.toString();
    // 매뉴얼에서 뽑은 글이 =, +, -, @로 시작하면 Excel이 수식으로 실행한다 — 앞에 '를 붙여 글로 (숫자는 그대로)
    if (!(value instanceof Number)
        && !text.isEmpty()
        && "=+-@\t\r".indexOf(text.charAt(0)) >= 0
        && !NUMBER.matcher(text).matches()) text = "'" + text;
    if (text.contains(",") || text.contains("\"") || text.contains("\n") || text.contains("\r"))
      return "\"" + text.replace("\"", "\"\"") + "\"";
    return text;
  }
}
