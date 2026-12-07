import { vi } from 'vitest';
import i18n from '../';
import { LANGUAGE_LIST } from '../../util';

describe('i18n.test.ts', () => {
  let languageGetter: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    languageGetter = vi.spyOn(window.navigator, 'language', 'get');
    localStorage.clear();
  });
  afterEach(() => {
    vi.clearAllMocks();
  });
  describe('$', () => {
    it('en-US', async () => {
      languageGetter.mockReturnValue('en-US');
      await i18n.init();
      expect(i18n.t('copy')).toEqual('Copy');
    });

    it('zh-CN', async () => {
      languageGetter.mockReturnValue('zh-CN');
      await i18n.init();
      expect(i18n.t('copy')).toEqual('复制');
    });

    it('keeps the previous language until the new one is loaded, then notifies subscribers', async () => {
      await i18n.changeLanguage('en-US');
      const listener = vi.fn();
      const unsubscribe = i18n.subscribe(listener);
      const switching = i18n.changeLanguage('fr-FR');
      expect(i18n.t('copy')).toEqual('Copy');
      await switching;
      unsubscribe();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(i18n.t('copy')).toEqual('Copier');
      expect(localStorage.getItem('excel-language')).toEqual('fr-FR');
    });

    it('labels a translation leaves out fall back to English', async () => {
      await i18n.changeLanguage('fr-FR');
      expect(i18n.t('filter-values')).toEqual('Values');
    });
  });
  describe('get current language', () => {
    for (const item of LANGUAGE_LIST) {
      it(`mock navigator.language = ${item}`, async () => {
        languageGetter.mockReturnValue(item);
        await i18n.init();
        expect(i18n.current).toEqual(item);
      });
    }
  });
});
