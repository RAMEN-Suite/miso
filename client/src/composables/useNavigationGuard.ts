import { useAppStore } from "../store/app";

export function useNavigationGuard() {
  const { openModals } = useAppStore();

  function hasOpenModal(): boolean {
    if (openModals.value.length === 0) {
      return true;
    }

    const answer: boolean = window.confirm("Do you really want to leave? You should finish the action in the modal");

    // cancel the navigation and stay on the same page
    if (!answer) {
      return false;
    }

    return true;
  }

  return { hasOpenModal };
}
