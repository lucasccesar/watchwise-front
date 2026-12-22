import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { homeMessages } from '../../i18n/catalogs/home.messages';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-home-footer',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './home-footer.component.html',
  styleUrl: './home-footer.component.css',
})
export class HomeFooterComponent {
  protected readonly copy = homeMessages;
  protected readonly copyrightYear = new Date().getFullYear();
}
