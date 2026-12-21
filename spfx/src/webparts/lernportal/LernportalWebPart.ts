import * as React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Version } from '@microsoft/sp-core-library';
import {
  type IPropertyPaneConfiguration,
  PropertyPaneDropdown,
  PropertyPaneTextField
} from '@microsoft/sp-property-pane';
import { BaseClientSideWebPart } from '@microsoft/sp-webpart-base';
import type { IReadonlyTheme } from '@microsoft/sp-component-base';

import * as strings from 'LernportalWebPartStrings';
import App, { type IAppProps } from './components/App';
import { CourseService } from './services/CourseService';
import { BrandingService } from './services/BrandingService';
import { LmsApiClient } from './services/LmsApiClient';
import type { ViewName } from './models';

export interface ILernportalWebPartProps {
  title: string;
  apiBaseUrl: string;
  apiAppIdUri: string;
  courseSiteUrl: string;
  startView: ViewName;
}

export default class LernportalWebPart extends BaseClientSideWebPart<ILernportalWebPartProps> {
  private _root: Root | undefined;
  private _isDarkTheme = false;

  public render(): void {
    const configured = !!this.properties.apiBaseUrl && !!this.properties.apiAppIdUri;
    const webUrl = this.properties.courseSiteUrl || this.context.pageContext.web.absoluteUrl;

    const props: IAppProps = {
      title: this.properties.title,
      configured,
      startView: this.properties.startView || 'start',
      userDisplayName: this.context.pageContext.user.displayName,
      webPartVersion: this.context.manifest.version,
      isDarkTheme: this._isDarkTheme,
      courses: new CourseService(this.context.spHttpClient, webUrl),
      branding: new BrandingService(this.context.spHttpClient, webUrl),
      api: configured
        ? new LmsApiClient(this.context.aadHttpClientFactory, this.properties.apiBaseUrl, this.properties.apiAppIdUri)
        : undefined
    };

    if (!this._root) {
      this._root = createRoot(this.domElement);
    }
    this._root.render(React.createElement(App, props));
  }

  protected onThemeChanged(currentTheme: IReadonlyTheme | undefined): void {
    if (!currentTheme) return;
    this._isDarkTheme = !!currentTheme.isInverted;
    const { semanticColors, palette } = currentTheme;
    const set = (name: string, value: string | undefined): void => {
      this.domElement.style.setProperty(name, value || null);
    };
    if (semanticColors) {
      set('--lms-text', semanticColors.bodyText);
      set('--lms-subtle', semanticColors.bodySubtext);
      set('--lms-bg', semanticColors.bodyBackground);
      set('--lms-card', semanticColors.cardStandoutBackground);
      set('--lms-border', semanticColors.bodyDivider);
      set('--lms-link', semanticColors.link);
    }
    if (palette) {
      set('--lms-primary', palette.themePrimary);
      set('--lms-primary-dark', palette.themeDarker);
      set('--lms-primary-light', palette.themeLighterAlt);
    }
  }

  protected onDispose(): void {
    this._root?.unmount();
    this._root = undefined;
  }

  protected get dataVersion(): Version {
    return Version.parse('1.0');
  }

  protected get disableReactivePropertyChanges(): boolean {
    return true;
  }

  protected getPropertyPaneConfiguration(): IPropertyPaneConfiguration {
    return {
      pages: [
        {
          header: { description: strings.PropertyPaneDescription },
          groups: [
            {
              groupName: strings.ConnectionGroupName,
              groupFields: [
                PropertyPaneTextField('apiBaseUrl', {
                  label: strings.ApiBaseUrlLabel,
                  description: strings.ApiBaseUrlDescription
                }),
                PropertyPaneTextField('apiAppIdUri', {
                  label: strings.ApiAppIdUriLabel,
                  description: strings.ApiAppIdUriDescription
                }),
                PropertyPaneTextField('courseSiteUrl', {
                  label: strings.CourseSiteUrlLabel,
                  description: strings.CourseSiteUrlDescription
                })
              ]
            },
            {
              groupName: strings.DisplayGroupName,
              groupFields: [
                PropertyPaneTextField('title', { label: strings.TitleLabel }),
                PropertyPaneDropdown('startView', {
                  label: strings.StartViewLabel,
                  options: [
                    { key: 'start', text: strings.NavStart },
                    { key: 'catalog', text: strings.NavCatalog },
                    { key: 'certificates', text: strings.NavCertificates },
                    { key: 'team', text: strings.NavTeam },
                    { key: 'admin', text: strings.NavAdmin }
                  ]
                })
              ]
            }
          ]
        }
      ]
    };
  }
}
