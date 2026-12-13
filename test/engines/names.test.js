import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanName, uniqueName } from "../../server/names.js";

test("ordinary names are left alone", () => {
  for (const name of ["Ana", "José", "Дмитро", "李小龙", "สมชาย", "O'Brien-Smith", "R2-D2", "😀 Sam", "Sir. X!"]) {
    assert.equal(cleanName(name), name);
  }
  assert.equal(cleanName("  Ana   Maria  "), "Ana Maria");
});

test("anything without a visible character becomes the default", () => {
  for (const name of [undefined, null, 5, {}, [], "", "   ", "​​", "‍", "ㅤ", "⠀", "́", "\n\t"]) {
    assert.equal(cleanName(name), "Player", JSON.stringify(name));
  }
});

test("direction, invisible and control characters are removed", () => {
  assert.equal(cleanName("‮gnp.exe"), "gnp.exe");
  assert.equal(cleanName("A​n﻿a\u0000"), "Ana");
  assert.equal(cleanName("line\nbreak"), "line break");
});

test("stacked accents are capped, real ones kept", () => {
  assert.equal(cleanName("Z" + "̵".repeat(12)), "Z" + "̵".repeat(3));
  assert.equal(cleanName("é"), "é");
});

test("16 characters, never half of one", () => {
  assert.equal(cleanName("x".repeat(17000)).length, 16);
  assert.equal(cleanName("a".repeat(15) + "😀b"), "a".repeat(15) + "😀");
  assert.ok(cleanName("a".repeat(15) + "😀").isWellFormed());
});

test("a name already in the room gets a number, and lookalikes count as the same", () => {
  assert.equal(uniqueName("Ana", ["Bo"]), "Ana");
  assert.equal(uniqueName("Ana", ["Ana"]), "Ana 2");
  assert.equal(uniqueName("ana", ["Ana", "Ana 2"]), "ana 3");
  assert.equal(uniqueName("A‍na", ["Ana"]), "A‍na 2");
  assert.equal(uniqueName("Ａｎａ", ["Ana"]), "Ａｎａ 2");
  const long = "x".repeat(16);
  assert.equal(uniqueName(long, [long]), "x".repeat(14) + " 2");
});
