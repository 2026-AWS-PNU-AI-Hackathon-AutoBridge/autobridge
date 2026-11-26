package io.autobridge.api.support;

import jakarta.validation.Validation;
import jakarta.validation.Validator;
import java.util.Set;
import java.util.TreeSet;

/** 요청 record의 Bean Validation 결과 — 틀린 칸 경로 집합 (컨트롤러의 @Valid와 같은 검사). */
public final class TestValidation {
  private static final Validator VALIDATOR =
      Validation.buildDefaultValidatorFactory().getValidator();

  private TestValidation() {}

  public static Set<String> invalid(Object request) {
    var paths = new TreeSet<String>();
    VALIDATOR.validate(request).forEach(v -> paths.add(v.getPropertyPath().toString()));
    return paths;
  }
}
