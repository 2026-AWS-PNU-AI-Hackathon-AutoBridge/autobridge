package io.autobridge.api;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

@Tag("contract")
class ContractPendingTest {
  @Test
  void everyContractOperationIsVerifiedOrPending() throws Exception {
    try (var stream = getClass().getResourceAsStream("/contract-pending.txt")) {
      assertTrue(stream != null, "contract-pending.txt is required");
      List<String> operations =
          new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))
              .lines()
              .filter(line -> !line.isBlank())
              .toList();
      var spec =
          new ObjectMapper()
              .readTree(
                  Files.readString(
                      Path.of(System.getProperty("contractsDir"), "openapi.public.json")));
      var contractIds = new HashSet<String>();
      spec.path("paths")
          .properties()
          .forEach(path ->
              path.getValue()
                  .properties()
                  .forEach(
                      method -> contractIds.add(method.getValue().path("operationId").asText())));
      Set<String> verified =
          Set.of(
              "A1", "G1", "G2", "B1", "B2", "B3", "B4", "C1", "C2", "C3", "C4", "C5", "C6", "C7",
              "D1", "D2", "E1", "E2", "E3", "E4", "E5", "E6", "E7", "F1", "F2", "F3", "F4");
      var accountedFor = new HashSet<>(operations);
      accountedFor.addAll(verified);
      assertEquals(33, contractIds.size());
      assertEquals(contractIds, accountedFor);
      assertEquals(operations.size(), operations.stream().distinct().count());
      assertTrue(operations.stream().allMatch(id -> id.matches("[A-G][1-7]")));
      assertTrue(operations.stream().noneMatch(verified::contains));
    }
  }
}
