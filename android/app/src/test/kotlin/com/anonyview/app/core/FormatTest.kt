package com.anonyview.app.core

import org.junit.Assert.assertEquals
import org.junit.Test

class FormatTest {
  @Test fun counts() {
    assertEquals("—", Format.count(null))
    assertEquals("0", Format.count(0))
    assertEquals("999", Format.count(999))
    assertEquals("1K", Format.count(1000))
    assertEquals("1.5K", Format.count(1500))
    assertEquals("1M", Format.count(999999))
    assertEquals("1.2M", Format.count(1200000))
    assertEquals("2.5B", Format.count(2500000000L))
    assertEquals("1T", Format.count(1000000000000L))
    assertEquals("—", Format.count(-1500))
    assertEquals("—", Format.count(Long.MIN_VALUE))
    assertEquals("", Format.date(Long.MAX_VALUE))
  }

  @Test fun dates() {
    assertEquals("", Format.date(null))
    assertEquals("", Format.date(0))
    assertEquals("", Format.date(-5))
    assertTrueYear()
  }

  private fun assertTrueYear() {
    org.junit.Assert.assertTrue(Format.date(1760000000L).contains("2025"))
  }
}
