export const noServerFn = {
  "ImportSpecifier[imported.name='createServerFn']":
    "Make a server function only in #/data/<resource>/<name>-server.ts, where its input and session are checked.",
};

const CALLS_API = String.raw`CallExpression[callee.property.name=/^\$(get|post|patch|put|delete)$/]`;

export const asksInSite = {
  [CALLS_API]:
    "Ask the API only in #/lib/api/, and import the function that asks here.",
};

export const asksInData = {
  [CALLS_API]:
    "Ask the API only in #/data/<resource>/<name>-query.ts or <name>-mutation.ts.",
};

export const leavesInARead = {
  "CallExpression[callee.name='redirect']":
    "Never throw a redirect in a read. Once the page is on its way, the web server can't send one, so the person sees a general error. Redirect in beforeLoad of the page. When the session has ended, leaveWhenSignedOut in #/router.tsx leads to the sign-in page.",
  "CallExpression[callee.name='notFound'] > ObjectExpression > Property[key.name=/^(data|headers)$/]":
    "Delete this. The browser can get it as it is, with anything private in it. A notFound in a read may only hold a routeId.",
};

export const queryParts = {
  "Property[key.name=/^(queryFn|mutationFn)$/], CallExpression[callee.name=/^(queryOptions|infiniteQueryOptions)$/]":
    "Put it in #/data/<resource>/<name>-query.ts or <name>-mutation.ts, where every read and change is.",
};

export const onlyInData = {
  ...queryParts,
  ...asksInData,
};

export const typedAddress = {
  ":matches(Literal[value=/^\\/api\\//], TemplateElement[value.raw=/^\\/api\\//])":
    'Name the address through the typed client: client.api.notes[":id"].$get({ param: { id } }). A wrong address or answer then fails the type check. Use .$path(...) where a link needs it.',
};

export const readsAnswers = {
  ...typedAddress,
  [`${CALLS_API}:not(CallExpression[callee.name='read'] > *)`]:
    "Put read(...) from #/lib/api-client.ts around it, which throws a RequestError when the API refuses. An answer that is no JSON or text, such as a stream or a file, belongs in #/lib/api/.",
};

export const asksInOnePlace = {
  "CallExpression[callee.name='fetch'], CallExpression[callee.object.name=/^(globalThis|window|self)$/][callee.property.name='fetch'], MemberExpression[property.name='sendBeacon']":
    "Ask our API through the client in #/lib/api/client.ts. Any other request belongs in #/lib/api/ too.",
};

const SAVE =
  ":matches(CallExpression[callee.name=/^(useMutation|mutationOptions)$/], CallExpression[callee.name=/^(useMutation|mutationOptions)$/] > TSSatisfiesExpression) > ObjectExpression";

const EXPORTED = "ExportNamedDeclaration >";

export const savesOnce = {
  [`${EXPORTED} FunctionDeclaration[params.length>0], ${EXPORTED} VariableDeclaration > VariableDeclarator > :function[params.length>0]`]:
    "The hook takes nothing. Give every value when saving, as one object: mutationFn: async ({ id, ...json }) => .... One hook then works for every row.",
  "Property[key.name='mutationFn'] > :function > Identifier.params[typeAnnotation.typeAnnotation.type='TSObjectKeyword']":
    "Name the fields, such as { id: string; name: string }. object lets a wrong value through the type check.",
  [`${SAVE}:has(> Property[key.name='onMutate']:has(CallExpression[callee.property.name=/^set(Query|Queries)Data$/])):not(:has(> Property[key.name='onError']))`]:
    "Add onError, and put back what onMutate changed. Otherwise the screen shows a change that was never saved.",
  "ImportDeclaration[source.value=/^(sonner|@repo\\/ui\\/toaster|#\\/lib\\/(say|toast|toaster)\\.tsx?)$/]":
    "Show the message where the person pressed the button, after await. The same change may need other words elsewhere.",
  [`${SAVE} > Property[key.name='retry']`]:
    "Delete this. A change that is sent again can be saved twice. Let the person press the button again.",
  "UnaryExpression[operator='void'] > CallExpression[callee.property.name=/^(invalidate|refetch|reset)Queries$/]:not(Property[key.name=/^on(Error|Settled)$/] *)":
    "Return it: onSuccess: async () => queryClient.invalidateQueries({ queryKey: ... }). A save is done when the screen shows the new data.",
  [`${SAVE} > Property[key.name='onError'] CallExpression[callee.property.name=/^(invalidate|refetch|reset)Queries$/]:not(UnaryExpression[operator='void'] *, Property[key.name='onError'] > :function :function *)`]:
    "Don't wait here: onError: () => { void queryClient.invalidateQueries({ queryKey: ... }); }. The person hears of the refusal only when onError ends.",
  [`${SAVE} > Property[key.name=/^on(Error|Settled)$/] > :matches(Identifier, MemberExpression).value`]:
    "Write the function here: onError: (error) => { showError(error); }. Put void before a refresh. The person hears of the refusal only when onError ends.",
  [`${SAVE} > Property[key.name='onSettled'] CallExpression[callee.property.name=/^(invalidate|refetch|reset)Queries$/]`]:
    "Return the refresh in onSuccess, so a save is done when the screen shows the new data. If a refusal needs one too, write it in onError with void, so the person hears of the refusal at once.",
};

export const refreshesOnce = {
  "ExpressionStatement:has(CallExpression[callee.property.name='cancelQueries']) + :matches(ExpressionStatement, ReturnStatement, VariableDeclaration):has(CallExpression[callee.property.name='invalidateQueries'])":
    "Leave out cancelQueries before invalidateQueries, which stops the running reads by itself. With it, a list that waits for such a read can stay loading forever.",
};

export const readsOneWay = {
  "VariableDeclarator[init.callee.name='useSuspenseQuery'] > ObjectPattern[properties.length=1] > Property[key.name='data'], MemberExpression[property.name='data'] > CallExpression[callee.name='useSuspenseQuery']":
    "Read with useRead(<name>QueryOptions()) from #/lib/reads.ts, which returns the data. useSuspenseQuery is only for a screen that also needs refetch or isFetching. jigo fix writes that file.",
  "ObjectPattern > Property[key.name='mutateAsync'][value.name='mutateAsync']":
    "Give it a name that says what is saved: const { mutateAsync: addNote } = useAddNoteMutation().",
  "ObjectPattern > Property[key.name='mutate'], MemberExpression[property.name='mutate']":
    "Use mutateAsync with a name that says what is saved, and handle its failure here. The code can then wait for the save.",
};
