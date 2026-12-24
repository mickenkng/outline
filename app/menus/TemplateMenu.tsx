import { observer } from "mobx-react";
import * as React from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import { breakpoint } from "@shared/styles/breakpoint";
import type Template from "~/models/Template";
import { OverflowMenuButton } from "~/components/Menu/OverflowMenuButton";
import { DropdownMenu } from "~/components/Menu/DropdownMenu";
import { MenuSeparator } from "~/components/primitives/components/Menu";
import Switch from "~/components/Switch";
import { ActionContextProvider } from "~/hooks/useActionContext";
import useMobile from "~/hooks/useMobile";
import usePolicy from "~/hooks/usePolicy";
import { useTemplateSettingsActions } from "~/hooks/useTemplateSettingsActions";

type Props = {
  template: Template;
  onEdit?: () => void;
  /** Whether to render the trigger as a neutral button with a border on hover */
  neutral?: boolean;
  /** Whether to include display options such as the full-width toggle */
  showDisplayOptions?: boolean;
};

function TemplateMenu({
  template,
  onEdit,
  neutral,
  showDisplayOptions,
}: Props) {
  const { t } = useTranslation();
  const can = usePolicy(template);
  const isMobile = useMobile();
  const rootAction = useTemplateSettingsActions(template, onEdit);

  const handleFullWidthToggle = React.useCallback(
    (checked: boolean) => {
      void template.save({ fullWidth: checked });
    },
    [template]
  );

  const displayOptions = React.useMemo<React.ReactNode>(() => {
    if (!showDisplayOptions || !can.update || isMobile) {
      return null;
    }

    return (
      <>
        <MenuSeparator />
        <DisplayOptions>
          <Style>
            <ToggleMenuItem
              width={26}
              height={14}
              label={t("Full width")}
              labelPosition="left"
              checked={template.fullWidth}
              onChange={handleFullWidthToggle}
            />
          </Style>
        </DisplayOptions>
      </>
    );
  }, [
    showDisplayOptions,
    can.update,
    isMobile,
    t,
    template.fullWidth,
    handleFullWidthToggle,
  ]);

  return (
    <ActionContextProvider value={{ activeModels: [template] }}>
      <DropdownMenu
        action={rootAction}
        align="end"
        ariaLabel={t("Template options")}
        append={displayOptions}
      >
        <OverflowMenuButton neutral={neutral} />
      </DropdownMenu>
    </ActionContextProvider>
  );
}

const ToggleMenuItem = styled(Switch)`
  * {
    font-weight: normal;
    color: ${s("textSecondary")};
  }
`;

const DisplayOptions = styled.div`
  padding: 8px 0 0;
`;

const Style = styled.div`
  padding: 12px;

  ${breakpoint("tablet")`
    padding: 4px 12px;
    font-size: 14px;
  `};
`;

export default observer(TemplateMenu);
