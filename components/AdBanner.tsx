import { useState } from 'react';
import { View, StyleSheet, Platform } from 'react-native';
import { BannerAd, BannerAdSize, TestIds } from 'react-native-google-mobile-ads';

// Real AdMob banner unit for Android. iOS falls back to Google's test unit
// until a matching iOS unit is created — swap it in the same way.
const BANNER_UNIT_ID =
  Platform.OS === 'android'
    ? 'ca-app-pub-3708607837156422/2970093785'
    : TestIds.BANNER;

/**
 * Customer-facing AdMob banner. Used only on customer screens (never on
 * vendor/admin, checkout, payment or splash screens).
 *
 * Plain banner: no border, no background. The container stays collapsed
 * (zero height) and only opens up once the ad has actually loaded, so no
 * empty placeholder space is left behind when an ad can't be served.
 */
export default function AdBanner() {
  const [loaded, setLoaded] = useState(false);

  return (
    <View style={loaded ? styles.wrap : styles.collapsed}>
      <BannerAd
        unitId={BANNER_UNIT_ID}
        size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
        requestOptions={{ requestNonPersonalizedAdsOnly: true }}
        onAdLoaded={() => setLoaded(true)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 12,
  },
  // Zero height + clipped until the ad loads, so nothing reserves space.
  collapsed: {
    height: 0,
    overflow: 'hidden',
  },
});
