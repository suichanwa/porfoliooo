type AnalyticsEventParams = Record<
  string,
  string | number | boolean | null | undefined
>;

type PageSection =
  | "home"
  | "about"
  | "books"
  | "book_reader"
  | "letters"
  | "write_letter"
  | "planetarium"
  | "other";

type NavigationSurface = "desktop_main" | "desktop_more" | "mobile";

const PROD_ANALYTICS_HOSTNAME = "porfoliooo.web.app";
const IGNORE_ANALYTICS_STORAGE_KEY = "ignore_analytics";
const GA_MEASUREMENT_ID = "G-QSTD7G1DWC";

let analyticsInstance: import("firebase/analytics").Analytics | null = null;
let analyticsPromise: Promise<import("firebase/analytics").Analytics | null> | null =
  null;

const setGaGlobalDisable = (disabled: boolean) => {
  if (typeof window === "undefined") return;
  (window as unknown as Record<string, unknown>)[`ga-disable-${GA_MEASUREMENT_ID}`] =
    disabled;
};

/**
 * Reads optional ?dev_ignore=1 / ?dev_ignore=0 query toggle and returns whether
 * analytics should be suppressed for this browser (dev builds, non-prod hosts,
 * or persistent localStorage opt-out).
 */
const shouldIgnoreAnalytics = (): boolean => {
  if (typeof window === "undefined") {
    return true;
  }

  let isIgnored = false;
  try {
    const params = new URLSearchParams(window.location.search);
    const devIgnoreParam = params.get("dev_ignore");
    if (devIgnoreParam === "1") {
      window.localStorage.setItem(IGNORE_ANALYTICS_STORAGE_KEY, "1");
    } else if (devIgnoreParam === "0") {
      window.localStorage.removeItem(IGNORE_ANALYTICS_STORAGE_KEY);
    }
    isIgnored = window.localStorage.getItem(IGNORE_ANALYTICS_STORAGE_KEY) === "1";
  } catch {
    // Ignore storage access errors in strict private browsing modes
  }

  const isProdHost = window.location.hostname === PROD_ANALYTICS_HOSTNAME;
  const blocked = !import.meta.env.PROD || !isProdHost || isIgnored;
  setGaGlobalDisable(blocked);
  return blocked;
};

const cleanEventParams = (eventParams?: AnalyticsEventParams) => {
  if (!eventParams) {
    return undefined;
  }

  return Object.fromEntries(
    Object.entries(eventParams).filter(([, value]) => value !== undefined && value !== null),
  ) as Record<string, string | number | boolean>;
};

const getPagePath = () =>
  typeof window === "undefined" ? undefined : window.location.pathname;

const getPageSection = (pagePath?: string): PageSection => {
  if (!pagePath) {
    return "other";
  }

  if (pagePath === "/") return "home";
  if (pagePath.startsWith("/about")) return "about";
  if (pagePath.startsWith("/books")) return "books";
  if (pagePath.startsWith("/read/")) return "book_reader";
  if (pagePath.startsWith("/letters")) return "letters";
  if (pagePath.startsWith("/write-letter")) return "write_letter";
  if (pagePath.startsWith("/planetarium")) return "planetarium";

  return "other";
};

const getReferrerPath = () => {
  if (typeof document === "undefined" || !document.referrer) {
    return undefined;
  }

  try {
    const referrerUrl = new URL(document.referrer);
    return referrerUrl.pathname || "/";
  } catch {
    return document.referrer;
  }
};

const getPageContext = () => {
  const pagePath = getPagePath();

  return {
    page_path: pagePath,
    page_section: getPageSection(pagePath),
    page_title: typeof document === "undefined" ? undefined : document.title,
    page_referrer: getReferrerPath(),
  };
};

export async function initializeFirebaseAnalytics() {
  if (shouldIgnoreAnalytics()) {
    // If GA4 was initialized earlier in the same tab before ?dev_ignore=1 was visited,
    // immediately turn off collection and clear the cached instance.
    if (analyticsInstance) {
      const existing = analyticsInstance;
      analyticsInstance = null;
      analyticsPromise = null;
      try {
        const { setAnalyticsCollectionEnabled } = await import("firebase/analytics");
        setAnalyticsCollectionEnabled(existing, false);
      } catch {
        // Ignore cleanup errors if analytics module fails to load
      }
    }
    return null;
  }

  if (!analyticsPromise) {
    analyticsPromise = (async () => {
      try {
        const [{ app }, analyticsModule] = await Promise.all([
          import("./firebaseApp"),
          import("firebase/analytics"),
        ]);
        const supported = await analyticsModule.isSupported().catch(() => false);

        if (!supported || shouldIgnoreAnalytics()) {
          return null;
        }

        analyticsInstance = analyticsModule.getAnalytics(app);
        return analyticsInstance;
      } catch {
        return null;
      }
    })();
  }

  return analyticsPromise;
}

export async function trackAnalyticsEvent(
  eventName: string,
  eventParams?: AnalyticsEventParams,
) {
  if (shouldIgnoreAnalytics()) {
    return false;
  }

  const analytics = await initializeFirebaseAnalytics();

  if (!analytics) {
    return false;
  }

  try {
    const { logEvent } = await import("firebase/analytics");
    logEvent(analytics, eventName, cleanEventParams(eventParams));
    return true;
  } catch {
    return false;
  }
}

export async function trackNavigationClicked(details: {
  destinationPath: string;
  label: string;
  surface: NavigationSurface;
}) {
  return trackAnalyticsEvent("nav_click", {
    ...getPageContext(),
    destination_path: details.destinationPath,
    nav_label: details.label,
    nav_surface: details.surface,
  });
}

export async function trackBookOpened(details: {
  bookId: string;
  title: string;
  author: string;
  genre: string;
  pages: number;
  rating: number;
}) {
  return trackAnalyticsEvent("open_book", {
    book_id: details.bookId,
    book_title: details.title,
    author: details.author,
    genre: details.genre,
    page_count: details.pages,
    rating: details.rating,
    page_path: getPagePath(),
  });
}

export async function trackBookPageTurned(details: {
  bookId: string;
  page: number;
  totalPages: number;
  source: "prev" | "next" | "input";
}) {
  return trackAnalyticsEvent("book_page_turn", {
    ...getPageContext(),
    book_id: details.bookId,
    page_number: details.page,
    total_pages: details.totalPages,
    page_progress: Math.round((details.page / details.totalPages) * 100),
    turn_source: details.source,
  });
}

export async function trackBookThoughtsOpened(details: {
  bookId: string;
  title: string;
  genre: string;
  source: "reader" | "card";
}) {
  return trackAnalyticsEvent("book_thoughts_open", {
    ...getPageContext(),
    book_id: details.bookId,
    book_title: details.title,
    genre: details.genre,
    source: details.source,
  });
}

export async function trackBookPdfOpened(details: {
  bookId: string;
  title: string;
}) {
  return trackAnalyticsEvent("book_pdf_open", {
    ...getPageContext(),
    book_id: details.bookId,
    book_title: details.title,
  });
}

export async function trackBookZoomChanged(details: {
  bookId: string;
  title: string;
  scale: number;
}) {
  return trackAnalyticsEvent("book_zoom_change", {
    ...getPageContext(),
    book_id: details.bookId,
    book_title: details.title,
    zoom_percent: Math.round(details.scale * 100),
  });
}

export async function trackPlanetariumVisited(details?: {
  isMobile?: boolean;
  isLowEnd?: boolean;
  prefersReducedMotion?: boolean;
}) {
  return trackAnalyticsEvent("visit_planetarium", {
    is_mobile: details?.isMobile,
    is_low_end: details?.isLowEnd,
    prefers_reduced_motion: details?.prefersReducedMotion,
    page_path: getPagePath(),
  });
}

export async function trackPlanetariumViewModeChanged(details: {
  mode: "overview" | "explore" | "custom";
}) {
  return trackAnalyticsEvent("planetarium_view_mode", {
    ...getPageContext(),
    view_mode: details.mode,
  });
}

export async function trackPlanetariumToggleChanged(details: {
  control:
    | "show_orbits"
    | "show_labels"
    | "show_grid"
    | "show_perf";
  enabled: boolean;
}) {
  return trackAnalyticsEvent("planetarium_toggle", {
    ...getPageContext(),
    control_name: details.control,
    control_enabled: details.enabled,
  });
}

export async function trackPlanetariumDistanceScaleChanged(details: {
  mode: "power" | "log" | "hybrid";
}) {
  return trackAnalyticsEvent("planetarium_distance_scale", {
    ...getPageContext(),
    distance_scale_mode: details.mode,
  });
}

export async function trackPlanetariumBodySelected(details: {
  bodyId: string;
  source: "canvas" | "picker" | "search";
}) {
  return trackAnalyticsEvent("planetarium_body_select", {
    ...getPageContext(),
    body_id: details.bodyId,
    select_source: details.source,
  });
}

export async function trackPlanetariumPickerToggled(details: {
  open: boolean;
}) {
  return trackAnalyticsEvent("planetarium_picker_toggle", {
    ...getPageContext(),
    picker_open: details.open,
  });
}

export async function trackLetterSent(details: {
  hasName: boolean;
  messageLength: number;
}) {
  return trackAnalyticsEvent("send_letter", {
    has_name: details.hasName,
    message_length: details.messageLength,
    page_path: getPagePath(),
  });
}

export async function trackLetterDraftStarted(details: {
  hasName: boolean;
  messageLength: number;
}) {
  return trackAnalyticsEvent("letter_draft_start", {
    ...getPageContext(),
    has_name: details.hasName,
    message_length: details.messageLength,
  });
}

export async function trackLetterValidationFailed(details: {
  reason: "empty_message";
}) {
  return trackAnalyticsEvent("letter_validation_fail", {
    ...getPageContext(),
    reason: details.reason,
  });
}

export async function trackMusicToggled(isPlaying: boolean) {
  return trackAnalyticsEvent("toggle_music", {
    ...getPageContext(),
    is_playing: isPlaying,
  });
}
