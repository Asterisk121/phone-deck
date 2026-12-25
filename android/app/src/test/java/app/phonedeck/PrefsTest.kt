package app.phonedeck

import org.junit.Assert.*
import org.junit.Test

class PrefsTest {
    private val wifi = "https://192.168.1.20:8766/"
    private val pin = "ab".repeat(32)

    @Test fun leavingWifiSavesItsAddressAndPinTogether() {
        val saved = requireNotNull(Prefs.wifiToRemember(wifi, pin, Prefs.USB_URL))
        assertEquals(wifi, saved.url)
        assertEquals(pin, saved.ca)
    }

    @Test fun reconnectingOrLeavingUsbKeepsTheSavedPairing() {
        assertNull(Prefs.wifiToRemember(wifi, pin, wifi))
        assertNull(Prefs.wifiToRemember(Prefs.USB_URL, null, wifi))
        assertNull(Prefs.wifiToRemember(Prefs.USB_URL, null, Prefs.USB_URL))
    }

    @Test fun neverReplaceASavedPairingWithAnIncompleteOne() {
        assertNull(Prefs.wifiToRemember(wifi, null, Prefs.USB_URL))
        assertNull(Prefs.wifiToRemember(wifi, "", Prefs.USB_URL))
    }

    @Test fun homeAddressesIncludeTheEndsOfThePrivateRanges() {
        for (host in listOf("10.0.0.1", "172.16.0.1", "172.31.255.254", "192.168.0.1", "pc.local")) {
            assertTrue(host, Prefs.isPrivateAddress(host))
        }
    }

    @Test fun unrelatedAddressesDoNotCountAsHomeAddresses() {
        for (host in listOf("172.15.0.1", "172.32.0.1", "192.169.0.1", "10.0.0.256", "10.0", "example.com")) {
            assertFalse(host, Prefs.isPrivateAddress(host))
        }
    }

    @Test fun aLostCableLeadsToTheSavedWifiSetupOnlyWithItsCertificate() {
        val saved = Prefs.Companion.SavedWifi(wifi, pin)
        assertEquals(saved, Prefs.otherWay(Prefs.USB_URL, saved, hasCert = true, autoWifi = false))
        assertNull(Prefs.otherWay(Prefs.USB_URL, saved, hasCert = false, autoWifi = false))
        assertNull(Prefs.otherWay(Prefs.USB_URL, null, hasCert = true, autoWifi = false))
        assertNull(Prefs.otherWay(Prefs.USB_URL, Prefs.Companion.SavedWifi("http://192.168.1.20/", pin), hasCert = true, autoWifi = false))
        assertNull(Prefs.otherWay(Prefs.USB_URL, Prefs.Companion.SavedWifi(wifi, ""), hasCert = true, autoWifi = false))
    }

    @Test fun wifiChosenByHandIsKeptUntilTheCableHasBeenOut() {
        val saved = Prefs.Companion.SavedWifi(wifi, pin)
        assertNull(Prefs.otherWay(wifi, saved, hasCert = true, autoWifi = false))
        assertEquals(Prefs.USB_URL, Prefs.otherWay(wifi, saved, hasCert = true, autoWifi = true)?.url)
        assertTrue(Prefs.mayLeaveWifi(wifi, pin))
        assertFalse(Prefs.mayLeaveWifi(wifi, null)) // it could not come back
        assertFalse(Prefs.mayLeaveWifi(Prefs.USB_URL, pin))
    }

    @Test fun theMoonJustPastFullLooksBack() {
        assertEquals("full tonight", fullMoon(.5, 0))
        assertEquals("full 1 d ago", fullMoon(.5 + 1 / 29.5, 29))
        assertEquals("full in 25 d", fullMoon(.5 + 4 / 29.5, 25))
        assertEquals("full in 7 d", fullMoon(.25, 7))
    }
}
