import { useRender } from "@base-ui/react/use-render";

export function ActionTile({
  label,
  icon,
  render,
}: {
  label: string;
  icon: React.ReactNode;
  render: useRender.RenderProp;
}) {
  return useRender({
    render,
    props: {
      className:
        "group/tile flex min-w-0 flex-1 basis-0 flex-col items-center gap-2 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
      children: (
        <>
          <span className="flex h-14 w-full items-center justify-center rounded-lg bg-action text-action-foreground transition duration-150 ease-out group-hover/tile:bg-action-pressed group-active/tile:scale-97 group-active/tile:bg-action-pressed [&_svg]:size-6">
            {icon}
          </span>
          <span className="text-label-sm whitespace-nowrap">{label}</span>
        </>
      ),
    },
  });
}
