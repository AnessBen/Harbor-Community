import { useSettings } from "@/lib/settings";
import { enterBigPicture } from "@/lib/big-picture";
import { flushSync } from "react-dom";
import { ArrowLeft, Gamepad2, Menu, Play, Search, Tv, X } from "lucide-react";
import { useCallback, useLayoutEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { ProfileAvatar } from "@/chrome/account-menu/account-menu-parts";
import { useSidebarNavigation } from "@/chrome/context-page-navigation";
import { AvatarImage } from "@/components/avatar-image";
import { DmUnreadBadge } from "@/components/dm/dm-unread-badge";
import { HarborMark } from "@/components/icons/harbor-mark";
import { MobileTabBarSurface, MobileTabHighlight } from "@/components/mobile-tab-bar-surface";
import { ParentalPinModal } from "@/components/parental-pin-modal";
import { useAuth } from "@/lib/auth";
import { pushBackHandler } from "@/lib/back-intercept";
import { useT } from "@/lib/i18n";
import { useParental } from "@/lib/parental";
import { useProfiles } from "@/lib/profiles";
import { useSearchActions } from "@/lib/search-context";
import { useDmUnreadBadgeCount } from "@/lib/social/dm-store";
import { currentAuthor, subscribeAuthor } from "@/lib/theme-auth";
import { useView, type View } from "@/lib/view";
import "./mobile-desktop-navigation.css";

const tabClass = "mobile-desktop-tab";
const tileClass = "mobile-desktop-menu-item";

export function MobileDesktopNavigation({
  preloadView,
  openRemote,
  destination,
}: {
  openRemote: () => void;
  destination: string;
  preloadView: (view: View) => Promise<unknown> | undefined;
}) {
  const t = useT();
  const { view, setView, canGoBack, goBack, openSettings } = useView();
  const { entries, kid, locked } = useSidebarNavigation();
  const { unlock } = useParental();
  const { setOpen: setSearchOpen } = useSearchActions();
  const { user } = useAuth();
  const { activeProfile } = useProfiles();
  const { settings } = useSettings();
  const author = useSyncExternalStore(subscribeAuthor, currentAuthor);
  const dmUnread = useDmUnreadBadgeCount();
  const dialog = useRef<HTMLDialogElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const menuAnimation = useRef<Animation | null>(null);
  const menuClosing = useRef(false);
  const navigationRequest = useRef(0);
  const dialogId = useId();

  const [menuOpen, setMenuOpen] = useState(false);
  const [menuSelection, setMenuSelection] = useState<View | null>(null);
  const [pendingPin, setPendingPin] = useState<View | null>(null);
  const contentTabs = [
    { id: kid ? "kids" : "home", label: kid ? "nav.kids" : "Watch", Icon: Tv },
    { id: "manga", label: "nav.manga" },
    { id: "ebook", label: "Books" },
    { id: "music", label: "nav.music" },
  ].flatMap((tab) => {
    const entry = entries.find(({ item }) => item.id === tab.id);
    return entry ? [{ ...tab, ...entry }] : [];
  });

  const closeMenu = useCallback((afterClose?: () => void) => {
    const panel = dialog.current;
    if (!panel?.open) {
      afterClose?.();
      return;
    }
    if (menuClosing.current) return;
    menuClosing.current = true;
    const currentHeight = panel.getBoundingClientRect().height;
    menuAnimation.current?.cancel();
    panel.dataset.phase = "closing";
    const finish = () => {
      panel.close();
      afterClose?.();
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      finish();
      return;
    }
    const animation = panel.animate(
      [
        { height: `${currentHeight}px` },
        { height: `${Math.min(currentHeight, menuButton.current?.offsetHeight ?? 60)}px` },
      ],
      { duration: 140, easing: "cubic-bezier(0.4, 0, 0.2, 1)", fill: "forwards" },
    );
    menuAnimation.current = animation;
    animation.finished.then(finish, () => {});
  }, []);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    const panel = dialog.current;
    const trigger = menuButton.current;
    if (!panel || !trigger) return;
    const position = () => {
      const rect = trigger.getBoundingClientRect();
      const width = Math.min(260, window.innerWidth - 32);
      const height = trigger.offsetHeight;
      const bottom = rect.top + (rect.height + height) / 2;
      panel.style.left = `${Math.max(16, rect.right - width)}px`;
      panel.style.bottom = `${window.innerHeight - bottom}px`;
      panel.style.width = `${width}px`;
      panel.style.maxHeight = `${Math.max(height, bottom - 12)}px`;
    };
    position();
    menuClosing.current = false;
    panel.dataset.phase = "opening";
    if (!panel.open) panel.showModal();
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const fullHeight = panel.getBoundingClientRect().height;
      const animation = panel.animate(
        [
          { height: `${Math.min(fullHeight, trigger.offsetHeight)}px` },
          { height: `${fullHeight}px` },
        ],
        { duration: 180, easing: "cubic-bezier(0.22, 0.8, 0.25, 1)", fill: "both" },
      );
      menuAnimation.current = animation;
      void animation.finished.then(
        () => animation.cancel(),
        () => {},
      );
    }
    window.addEventListener("resize", position);
    const removeBackHandler = pushBackHandler(() => {
      closeMenu();
      return true;
    });
    return () => {
      window.removeEventListener("resize", position);
      removeBackHandler();
      menuAnimation.current?.cancel();
      menuAnimation.current = null;
    };
  }, [menuOpen, closeMenu]);

  useLayoutEffect(() => {
    return () => {
      navigationRequest.current++;
    };
  }, [view]);

  const navigate = (destination: View, gated = false, afterNavigate?: () => void) => {
    if (menuClosing.current) return;
    const request = ++navigationRequest.current;
    // Keep the current page visible while the destination module loads.
    const ready = gated ? undefined : preloadView(destination)?.catch(() => {});
    if (dialog.current?.open && !menuClosing.current && !gated) {
      setMenuSelection(destination);
    }
    closeMenu(() => {
      const commit = () => {
        if (request !== navigationRequest.current) return;
        if (gated) setPendingPin(destination);
        else if (destination === "settings") openSettings();
        else setView(destination);
        afterNavigate?.();
      };
      if (ready) void ready.then(commit);
      else commit();
    });
  };

  return (
    <>
      <header className="mobile-desktop-header" data-harbor-topbar-content>
        {canGoBack && (
          <button
            type="button"
            aria-label={t("common.back")}
            onClick={() => {
              navigationRequest.current++;
              goBack();
            }}
            className="grid size-11 shrink-0 place-items-center rounded-full active:bg-ink/10"
          >
            <ArrowLeft size={20} className="dir-icon" />
          </button>
        )}
        <HarborMark className="size-7 shrink-0 text-accent" />
        <span className="truncate font-display text-[24px] font-medium tracking-tight">Harbor</span>
        {destination && !kid && !locked && (
          <button
            type="button"
            onClick={openRemote}
            className="ms-auto flex h-10 max-w-[38%] shrink-0 items-center gap-2 rounded-full bg-accent/15 px-3 text-sm font-semibold text-accent"
          >
            <Tv size={17} className="shrink-0" />
            <span className="truncate">{destination}</span>
          </button>
        )}
        {!kid && (
          <button
            type="button"
            className="mobile-desktop-header-search grid size-11 shrink-0 place-items-center rounded-full active:bg-ink/10"
            aria-label={t("Search")}
            title={t("Search")}
            onClick={() => flushSync(() => setSearchOpen(true))}
          >
            <Search size={24} strokeWidth={1.9} aria-hidden />
          </button>
        )}
      </header>
      <nav className="mobile-desktop-tabs" aria-label={t("Navigation")}>
        <MobileTabBarSurface className="mobile-desktop-dock">
          {contentTabs.map(({ item, label, Icon, gated }) => (
            <button
              key={item.id}
              type="button"
              className={tabClass}
              aria-label={t(label)}
              title={t(label)}
              aria-current={view === item.view ? "page" : undefined}
              onClick={() => navigate(item.view, gated)}
            >
              <MobileTabHighlight active={view === item.view}>
                <span className="mobile-desktop-tab-icon" aria-hidden>
                  {Icon ? <Icon size={22} strokeWidth={2.1} /> : item.render(view === item.view)}
                </span>
              </MobileTabHighlight>
            </button>
          ))}
          <button
            type="button"
            ref={menuButton}
            className={tabClass}
            aria-label={t("More")}
            title={t("More")}
            aria-controls={dialogId}
            aria-expanded={menuOpen}
            aria-haspopup="dialog"
            onClick={() => setMenuOpen(true)}
          >
            <MobileTabHighlight active={false}>
              <Menu size={28} strokeWidth={2.1} aria-hidden />
            </MobileTabHighlight>
          </button>
          {!locked && (
            <button
              type="button"
              className={tabClass}
              aria-label={t("You")}
              title={t("nav.settings")}
              aria-current={view === "settings" ? "page" : undefined}
              onClick={() => navigate("settings")}
            >
              <MobileTabHighlight active={view === "settings"}>
                <span className="relative grid size-7 shrink-0 place-items-center">
                  {author && !kid ? (
                    <AvatarImage src={author.avatar} className="size-7 rounded-full object-cover" />
                  ) : (
                    <ProfileAvatar
                      profile={activeProfile}
                      user={user}
                      fallbackAvatar={null}
                      size="sm"
                    />
                  )}
                  {author && !kid && dmUnread > 0 && (
                    <DmUnreadBadge count={dmUnread} className="absolute -end-2 -top-1" />
                  )}
                </span>
              </MobileTabHighlight>
            </button>
          )}
        </MobileTabBarSurface>
      </nav>
      <dialog
        id={dialogId}
        ref={dialog}
        aria-label={t("Explore Harbor")}
        className="mobile-desktop-menu"
        onClose={() => {
          menuClosing.current = false;
          setMenuSelection(null);
          setMenuOpen(false);
        }}
        onCancel={(event) => {
          event.preventDefault();
          closeMenu();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) closeMenu();
        }}
      >
        {menuOpen && (
          <div className="mobile-desktop-menu-strip">
            <div className="mobile-desktop-menu-content">
              {entries
                .filter(
                  ({ item }) =>
                    item.id !== "games" &&
                    (locked || item.id !== "settings") &&
                    !contentTabs.some((tab) => tab.item.id === item.id),
                )
                .map(({ item, gated }) => (
                  <button
                    key={item.id}
                    type="button"
                    className={tileClass}
                    aria-label={t(item.label)}
                    title={t(item.label)}
                    aria-current={view === item.view ? "page" : undefined}
                    data-selected={(menuSelection ?? view) === item.view ? "" : undefined}
                    onClick={() => navigate(item.view, gated)}
                  >
                    <span className="grid size-7 shrink-0 place-items-center" aria-hidden>
                      {item.render((menuSelection ?? view) === item.view)}
                    </span>
                    <span>{t(item.label)}</span>
                  </button>
                ))}
              {!kid && !locked && settings.bigPictureButton && (
                <button
                  type="button"
                  className={tileClass}
                  onClick={() => closeMenu(enterBigPicture)}
                >
                  <Tv size={26} aria-hidden />
                  <span>{t("Big Picture")}</span>
                </button>
              )}
              {!kid && !locked && (
                <button type="button" className={tileClass} onClick={() => closeMenu(openRemote)}>
                  <Gamepad2 size={26} />
                  <span>{t("Remote")}</span>
                </button>
              )}
              {kid && (
                <button
                  type="button"
                  className={tileClass}
                  aria-label={t("Play")}
                  title={t("Play")}
                  onClick={() => {
                    navigate("kids", false, () => {
                      window.dispatchEvent(new CustomEvent("harbor:kids-play"));
                    });
                  }}
                >
                  <Play size={24} aria-hidden />
                  {t("Play")}
                </button>
              )}
            </div>
            <button
              type="button"
              aria-label={t("Close")}
              title={t("Close")}
              autoFocus
              className="mobile-desktop-menu-close"
              onClick={() => closeMenu()}
            >
              <Menu
                className="mobile-desktop-menu-open-icon"
                size={28}
                strokeWidth={2.1}
                aria-hidden
              />
              <X
                className="mobile-desktop-menu-close-icon"
                size={28}
                strokeWidth={2.1}
                aria-hidden
              />
            </button>
          </div>
        )}
      </dialog>
      {pendingPin && (
        <ParentalPinModal
          mode={{
            kind: "unlock",
            onUnlock: () => {
              setPendingPin(null);
              if (pendingPin === "settings") openSettings();
              else setView(pendingPin);
            },
            onCancel: () => setPendingPin(null),
          }}
          verify={unlock}
        />
      )}
    </>
  );
}
