import {
  UNSTABLE_ToastRegion as ToastRegion,
  UNSTABLE_Toast as Toast,
  UNSTABLE_ToastQueue as ToastQueue,
  UNSTABLE_ToastContent as ToastContent,
  type ToastProps,
  Text,
} from 'react-aria-components/Toast';
import { Button } from './Button';
import { X } from 'lucide-react';
import './Toast.css';
import { flushSync } from 'react-dom';
import { type CSSProperties } from 'react';

// Define the type for your toast content. This interface defines the properties of your toast content, affecting what you
// pass to the queue calls as arguments.
interface MyToastContent {
  title: string;
  description?: string;
}

export type EditorToastQueue = ToastQueue<MyToastContent>;

/** Each editor owns its queue so toasts never leak into other editors on the page. */
export function createToastQueue(): EditorToastQueue {
  return new ToastQueue<MyToastContent>({
    // Wrap state updates in a CSS view transition.
    wrapUpdate(fn) {
      if ('startViewTransition' in document) {
        document.startViewTransition(() => {
          flushSync(fn);
        });
      } else {
        fn();
      }
    },
  });
}

export function MyToastRegion({ queue }: { queue: EditorToastQueue }) {
  return (
    <ToastRegion queue={queue}>
      {({ toast }) => (
        <MyToast toast={toast} style={{ viewTransitionName: toast.key } as CSSProperties}>
          <ToastContent>
            <Text slot="title">{toast.content.title}</Text>
            {toast.content.description && (
              <Text slot="description">{toast.content.description}</Text>
            )}
          </ToastContent>
          <Button slot="close" aria-label="Close" variant="quiet">
            <X size={16} />
          </Button>
        </MyToast>
      )}
    </ToastRegion>
  );
}

export function MyToast(props: ToastProps<MyToastContent>) {
  return <Toast {...props} />;
}
