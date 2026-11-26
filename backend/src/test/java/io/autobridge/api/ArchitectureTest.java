package io.autobridge.api;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.classes;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static com.tngtech.archunit.library.dependencies.SlicesRuleDefinition.slices;

import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import org.junit.jupiter.api.Test;
import org.springframework.stereotype.Repository;
import org.springframework.stereotype.Service;
import org.springframework.web.bind.annotation.RestController;

/** 패키지 구조 규칙 — 기능 패키지 사이에 순환이 없고, 서비스 · 저장소는 HTTP(서블릿 · ResponseEntity)를 모르고, 컨트롤러는 웹 계층에만 있다. */
class ArchitectureTest {
  private static final JavaClasses MAIN =
      new ClassFileImporter()
          .withImportOption(ImportOption.Predefined.DO_NOT_INCLUDE_TESTS)
          .importPackages("io.autobridge.api");

  @Test
  void featurePackagesHaveNoCycles() {
    slices().matching("io.autobridge.api.(*)..").should().beFreeOfCycles().check(MAIN);
  }

  @Test
  void commonDoesNotDependOnFeatures() {
    noClasses()
        .that()
        .resideInAPackage("io.autobridge.api.common..")
        .should()
        .dependOnClassesThat()
        .resideInAnyPackage(
            "io.autobridge.api.auth..",
            "io.autobridge.api.job..",
            "io.autobridge.api.device..",
            "io.autobridge.api.control..")
        .check(MAIN);
  }

  @Test
  void servicesAndRepositoriesDoNotUseHttpTypes() {
    noClasses()
        .that()
        .areAnnotatedWith(Service.class)
        .or()
        .areAnnotatedWith(Repository.class)
        .should()
        .dependOnClassesThat()
        .resideInAnyPackage("jakarta.servlet..")
        .orShould()
        .dependOnClassesThat()
        .haveFullyQualifiedName("org.springframework.http.ResponseEntity")
        .check(MAIN);
  }

  @Test
  void repositoriesDoNotCallServicesOrControllers() {
    noClasses()
        .that()
        .areAnnotatedWith(Repository.class)
        .should()
        .dependOnClassesThat()
        .areAnnotatedWith(Service.class)
        .orShould()
        .dependOnClassesThat()
        .areAnnotatedWith(RestController.class)
        .check(MAIN);
  }

  @Test
  void controllersAreNamedAsSuch() {
    classes()
        .that()
        .areAnnotatedWith(RestController.class)
        .should()
        .haveSimpleNameEndingWith("Controller")
        .check(MAIN);
  }
}
