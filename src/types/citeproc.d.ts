declare module 'citeproc' {
  const citeproc: {
    Engine: new (
      sys: {
        retrieveLocale: (lang: string) => string;
        retrieveItem: (id: string) => Record<string, unknown>;
      },
      styleXml: string,
      lang?: string
    ) => {
      updateItems: (ids: string[]) => void;
      makeBibliography: () => [Record<string, unknown>, string[]] | false;
      makeCitationCluster?: (items: Array<{ id: string }>) => string;
    };
  };
  export = citeproc;
}
